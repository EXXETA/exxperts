// The pictures of the installers, drawn from the app's icon and its word mark,
// so a new icon changes them too: build/setup/* for the Windows setup
// (installer/setup-window.nsh), and build/dmg-background.png with its @2x for the
// Mac's disk window. generate-icon.mts has to run first: it leaves the icon in
// build/icon-1024-preview.png.
//
// Run from the REPO ROOT (playwright resolves from the root node_modules):
//   npx tsx apps/desktop/scripts/generate-installer-art.mts
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const buildDir = path.join(desktopRoot, "build");
const brandDir = path.resolve(desktopRoot, "..", "web-ui", "public", "brand");
const asData = (file: string) => `data:image/png;base64,${fs.readFileSync(file).toString("base64")}`;
const icon = asData(path.join(buildDir, "icon-1024-preview.png"));

const browser = await chromium.launch();

// One picture per theme and per size Windows draws at. Width and height are those
// setup-window.nsh gives the picture: all above its first line. The icon keeps
// empty edges around its tile, as macOS wants them, so it is drawn larger than it looks.
const SETUP = { width: 440, height: 226, icon: 116, iconTop: 34, logo: 30, logoTop: 170 };
const SCALES = [100, 125, 150, 175, 200, 250, 300];
const THEMES = [
  { name: "light", ground: "#fafafa", track: "#e2e2e2", logo: "exxperts-logo.png" },
  { name: "dark", ground: "#161616", track: "#2f2f2f", logo: "exxperts-logo-negative.png" },
];
const LILAC = "#8ca5ff";

// The bar under it, as a short film that Windows' own player repeats: a piece of
// lilac runs through a grey track, slow at both ends.
const BAR = { width: 208, height: 4, piece: 0.36, frames: 54, fps: 30 };

/** A 24-bit BMP, the one kind of picture a Windows setup can show: rows from the bottom up, blue first. */
function bmp(rgba: Buffer, width: number, height: number): Buffer {
  const row = (width * 3 + 3) & ~3;
  const file = Buffer.alloc(54 + row * height);
  file.write("BM", 0);
  file.writeUInt32LE(file.length, 2);
  file.writeUInt32LE(54, 10);
  file.writeUInt32LE(40, 14);
  file.writeInt32LE(width, 18);
  file.writeInt32LE(height, 22);
  file.writeUInt16LE(1, 26);
  file.writeUInt16LE(24, 28);
  file.writeUInt32LE(row * height, 34);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4;
      const to = 54 + (height - 1 - y) * row + x * 3;
      file[to] = rgba[from + 2];
      file[to + 1] = rgba[from + 1];
      file[to + 2] = rgba[from];
    }
  }
  return file;
}

const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

/** How much of the pixel at x, y (0 to 1) lies in the round-ended piece from `from` to `to`, over the whole height. */
function within(x: number, y: number, from: number, to: number, height: number): number {
  const radius = height / 2;
  let hits = 0;
  for (let i = 0; i < 16; i++) {
    const px = x + ((i % 4) + 0.5) / 4, py = y + (Math.floor(i / 4) + 0.5) / 4;
    const nearest = Math.min(Math.max(px, from + radius), to - radius);
    if ((px - nearest) ** 2 + (py - radius) ** 2 <= radius ** 2) hits++;
  }
  return hits / 16;
}

/** An AVI as the animation control takes it: no sound, unpacked pictures of at most 256 colours. */
function barFilm(width: number, height: number, ground: number[], track: number[], lilac: number[]): Buffer {
  const colours = new Map<string, number>();
  const row = (width + 3) & ~3;
  const mix = (a: number[], b: number[], share: number) => a.map((value, i) => Math.round(value + (b[i] - value) * share));
  const frames: Buffer[] = [];
  for (let frame = 0; frame < BAR.frames; frame++) {
    const picture = Buffer.alloc(row * height);
    const time = frame / BAR.frames;
    const eased = time < 0.5 ? 2 * time * time : 1 - (2 - 2 * time) ** 2 / 2;
    const piece = width * BAR.piece;
    const from = -piece + (width + piece) * eased;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const inTrack = within(x, y, 0, width, height);
        const colour = mix(ground, mix(track, lilac, within(x, y, from, from + piece, height)), inTrack);
        const key = colour.join();
        if (!colours.has(key)) colours.set(key, colours.size);
        picture[(height - 1 - y) * row + x] = colours.get(key)!;
      }
    }
    frames.push(picture);
  }
  if (colours.size > 256) throw new Error(`the bar's film has ${colours.size} colours, more than the 256 it may have`);
  const palette = Buffer.alloc(1024);
  for (const [key, at] of colours) {
    const [r, g, b] = key.split(",").map(Number);
    palette.set([b, g, r], at * 4);
  }
  const u32 = (...values: number[]) => { const out = Buffer.alloc(values.length * 4); values.forEach((value, i) => out.writeUInt32LE(value, i * 4)); return out; };
  const u16 = (...values: number[]) => { const out = Buffer.alloc(values.length * 2); values.forEach((value, i) => out.writeUInt16LE(value, i * 2)); return out; };
  const chunk = (name: string, ...parts: Buffer[]) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from(name), u32(body.length), body, Buffer.alloc(body.length % 2)]); };
  const list = (name: string, ...parts: Buffer[]) => chunk("LIST", Buffer.from(name), ...parts);
  const size = row * height;
  const head = list("hdrl",
    chunk("avih", u32(Math.round(1e6 / BAR.fps), size * BAR.fps, 0, 0x10, BAR.frames, 0, 1, size, width, height, 0, 0, 0, 0)),
    list("strl",
      chunk("strh", Buffer.from("vidsDIB "), u32(0, 0, 0, 1, BAR.fps, 0, BAR.frames, size, 0xffffffff, 0), u16(0, 0, width, height)),
      chunk("strf", u32(40, width, height), u16(1, 8), u32(0, size, 0, 0, 256, 0), palette)));
  const film = list("movi", ...frames.map((frame) => chunk("00db", frame)));
  const index = chunk("idx1", ...frames.map((_, i) => Buffer.concat([Buffer.from("00db"), u32(0x10, 4 + i * (size + 8), size)])));
  return chunk("RIFF", Buffer.from("AVI "), head, film, index);
}

const setupDir = path.join(buildDir, "setup");
fs.rmSync(setupDir, { recursive: true, force: true });
fs.mkdirSync(setupDir, { recursive: true });
const page = await browser.newPage();
for (const theme of THEMES) {
  const logo = asData(path.join(brandDir, theme.logo));
  for (const percent of SCALES) {
    // Whole pixels, cut off as NSIS cuts them, and one row less so the line under it never overlaps.
    const at = (px: number) => Math.floor((px * percent) / 100);
    const width = at(SETUP.width), height = at(SETUP.height) - 1;
    // The loader names inner functions with __name, which a page doesn't have.
    await page.evaluate("globalThis.__name = (fn) => fn");
    const pixels = await page.evaluate(async ({ icon, logo, ground, edge, width, height, box }) => {
      const load = async (src: string) => { const image = new Image(); image.src = src; await image.decode(); return image; };
      const [tile, word] = [await load(icon), await load(logo)];
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const draw = canvas.getContext("2d")!;
      draw.fillStyle = ground;
      draw.fillRect(0, 0, width, height);
      draw.imageSmoothingQuality = "high";
      const left = Math.round((width - box.icon) / 2);
      // A dark icon on the dark ground gets a thin light edge: the same shape in white, a little larger, behind it.
      if (edge) {
        const shape = new OffscreenCanvas(box.icon, box.icon).getContext("2d")!;
        shape.imageSmoothingQuality = "high";
        shape.drawImage(tile, 0, 0, box.icon, box.icon);
        shape.globalCompositeOperation = "source-in";
        shape.fillStyle = "#ffffff";
        shape.fillRect(0, 0, box.icon, box.icon);
        draw.globalAlpha = 0.2;
        draw.drawImage(shape.canvas, left - box.edge, box.iconTop - box.edge, box.icon + 2 * box.edge, box.icon + 2 * box.edge);
        draw.globalAlpha = 1;
      }
      draw.drawImage(tile, left, box.iconTop, box.icon, box.icon);
      const wide = Math.round((box.logo * word.width) / word.height);
      draw.drawImage(word, Math.round((width - wide) / 2), box.logoTop, wide, box.logo);
      const data = draw.getImageData(0, 0, width, height).data;
      let text = "";
      for (let i = 0; i < data.length; i += 0x8000) text += String.fromCharCode(...data.subarray(i, i + 0x8000));
      return btoa(text);
    }, { icon, logo, ground: theme.ground, edge: theme.name === "dark", width, height, box: { edge: at(1), icon: at(SETUP.icon), iconTop: at(SETUP.iconTop), logo: at(SETUP.logo), logoTop: at(SETUP.logoTop) } });
    fs.writeFileSync(path.join(setupDir, `${theme.name}-${percent}.bmp`), bmp(Buffer.from(pixels, "base64"), width, height));
    fs.writeFileSync(path.join(setupDir, `${theme.name}-${percent}.avi`), barFilm(at(BAR.width), at(BAR.height), rgb(theme.ground), rgb(theme.track), rgb(LILAC)));
  }
}
await page.close();
console.log(`[generate-installer-art] wrote the setup's pictures and films, ${THEMES.length * SCALES.length} each, in ${setupDir}`);

// The Mac's disk window: the app at the left, Applications at the right, and an
// arrow from one to the other. electron-builder.yml puts the two icons at these
// places. Finder writes the names under them in black once there is a picture, in
// dark mode too, so the ground is light in both; and no words, so no language.
const DISK = { width: 640, height: 400, from: 180, to: 460, middle: 190 };
for (const scale of [1, 2]) {
  const page = await browser.newPage({ viewport: { width: DISK.width, height: DISK.height }, deviceScaleFactor: scale });
  const [left, right, y] = [DISK.from + 100, DISK.to - 100, DISK.middle];
  await page.setContent(`<!doctype html><style>html,body{margin:0;background:linear-gradient(#ffffff,#f2f2f2) no-repeat}svg{display:block}</style>
    <svg width="${DISK.width}" height="${DISK.height}" fill="none" stroke="#a9a9a9" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
      <path d="M${left} ${y}H${right}M${right - 13} ${y - 13}L${right} ${y}L${right - 13} ${y + 13}"/></svg>`);
  await page.screenshot({ path: path.join(buildDir, `dmg-background${scale === 2 ? "@2x" : ""}.png`) });
  await page.close();
}
console.log(`[generate-installer-art] wrote dmg-background.png and its @2x in ${buildDir}`);

await browser.close();
