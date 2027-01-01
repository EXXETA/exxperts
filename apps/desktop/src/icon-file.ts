// What a Mac program's icon files hold. Pure and free of electron, so a unit test runs it on its own (scripts/picked.test.mjs).

/** The smallest of the pictures in an icon file that is at least `least` pixels wide. Older icons hold no PNG: null. */
export function pngIn(icns: Buffer, least: number): Buffer | null {
  if (icns.toString("latin1", 0, 4) !== "icns") return null;
  let best: { wide: number; png: Buffer } | null = null;
  for (let at = 8; at + 8 <= icns.length;) {
    const length = icns.readUInt32BE(at + 4), png = icns.subarray(at + 8, at + length);
    if (length < 8) break;
    at += length;
    if (png.length < 24 || png.readUInt32BE(0) !== 0x89504e47) continue;
    const wide = png.readUInt32BE(16);
    if (!best || (wide >= least ? best.wide < least || wide < best.wide : wide > best.wide)) best = { wide, png };
  }
  return best && best.png;
}

/** The program's icon among the icon files it holds, most of which are for its documents. */
export function iconFileOf(files: readonly string[], info: Buffer): string | null {
  const icons = files.filter((each) => /\.icns$/i.test(each)), bare = (each: string) => each.replace(/\.icns$/i, "");
  const named = /<key>CFBundleIconFile<\/key>\s*<string>([^<]+)<\/string>/.exec(info.toString("utf8"))?.[1];
  return icons.find((each) => named && bare(each) === bare(named)) ?? icons.find((each) => /^(?:app|application|appicon)$/i.test(bare(each))) ?? (icons.length === 1 ? icons[0]! : icons.find((each) => info.includes(bare(each))) ?? null);
}
