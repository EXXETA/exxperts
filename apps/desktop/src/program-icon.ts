// A program's own picture, for the label beside what the person points at. On a Mac it is read from the program's icon file:
// the system draws an icon in its own time and hands out an empty tile until then.
import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import { iconFileOf, pngIn } from "./icon-file";

/** Twice as fine as the label draws it. */
const PIXELS = 36;
/** By then the system has drawn it. */
const AGAIN_MS = 700;

async function read(program: string): Promise<string> {
  if (process.platform === "darwin") {
    try {
      const contents = path.join(program, "Contents"), resources = path.join(contents, "Resources");
      const [files, info] = await Promise.all([fs.promises.readdir(resources), fs.promises.readFile(path.join(contents, "Info.plist"))]), name = iconFileOf(files, info);
      const png = name && pngIn(await fs.promises.readFile(path.join(resources, name)), PIXELS);
      if (png) return `data:image/png;base64,${png.toString("base64")}`;
    } catch {
      // Not a bundle as usual: the system's own is asked.
    }
    await app.getFileIcon(program, { size: "normal" });
    await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
  }
  const icon = await app.getFileIcon(program, { size: "normal" });
  return icon.isEmpty() ? "" : icon.toDataURL();
}

const known = new Map<string, string>();
/** Its picture once it is there, "" until then; `came` hears when it is. */
export function programIcon(program: string | undefined, came: () => void): string {
  if (!program) return "";
  const have = known.get(program);
  if (have === undefined) {
    known.set(program, "");
    void read(program).then((icon) => { if (icon) { known.set(program, icon); came(); } }, () => undefined);
  }
  return have ?? "";
}
