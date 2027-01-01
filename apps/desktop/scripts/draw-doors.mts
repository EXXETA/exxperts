// Draws the doors of the desktop app's own windows into src/doors.ts, with the
// app's own drawing (apps/web-ui/src/components/door-picture.tsx): the row of
// five from its welcome page (first-run-doors.tsx there) and the blue one alone.
// The windows run before the server does and can't ask it for a door.
//
// Run from the REPO ROOT after a change to how these doors are drawn:
//   npx tsx --tsconfig apps/web-ui/tsconfig.json apps/desktop/scripts/draw-doors.mts
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withHue } from "../../web-server/src/room-look-choice";

// The page's React, which only the page has.
const fromPage = createRequire(new URL("../../web-ui/package.json", import.meta.url));
const react = fromPage("react"), { renderToStaticMarkup } = fromPage("react-dom/server");
// The page keeps no state for a drawing outside a browser; these doors need none of it.
react.useSyncExternalStore = (_subscribe: unknown, now: () => unknown) => now();
const { DoorPicture } = await import("../../web-ui/src/components/door-picture");

const ROW = [
  { colour: "#8a55c7", text: "R", size: 46 },
  { colour: "#cc3f55", text: "O", size: 60 },
  { colour: "#4a63d8", text: "O", size: 78 },
  { colour: "#d2691e", text: "M", size: 60 },
  { colour: "#0f8285", text: "S", size: 46 },
] as const;

let drawn = 0;
function draw({ colour, text, size }: { colour: string; text: string; size: number }): string {
  const look = withHue({ colour, sign: { is: "letters", text } });
  const [light, dark] = ["light", "dark"].map((theme) => {
    Object.assign(globalThis, { document: { documentElement: { dataset: { theme } } } });
    return renderToStaticMarkup(react.createElement(DoorPicture, { look, name: "", size }));
  }) as [string, string];
  // A window can change its theme while it is open, so each colour holds both of its sides.
  const colours = dark.match(/oklch\(.*?\)/g) ?? [];
  let at = 0;
  const svg = light.replace(/oklch\(.*?\)/g, (side) => `light-dark(${side}, ${colours[at++]})`);
  if (at === 0 || at !== colours.length) throw new Error(`The light door has ${at} colours, the dark one ${colours.length}`);
  // Every drawing of its own names its gradients alike; on one page they must differ.
  const own = `door${drawn++}`, given = /id="(.*?)leaf"/.exec(svg)![1]!;
  return svg.replaceAll(`"${given}`, `"${own}`).replaceAll(`#${given}`, `#${own}`).replace("<svg ", `<svg width="${size}" height="${size}" `);
}

const row = ROW.map(draw), blue = draw({ ...ROW[2], size: 40 });
const text = `// Drawn by scripts/draw-doors.mts with the app's own doors: change them there.

/** The app's five doors, as its welcome page has them. */
export const DOOR_ROW: readonly string[] = [
${row.map((svg) => `  \`${svg}\`,`).join("\n")}
];

/** The blue one alone, 40 high. */
export const BLUE_DOOR = \`${blue}\`;
`;
const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "doors.ts");
fs.writeFileSync(file, text);
console.log(`${path.relative(process.cwd(), file)}: ${row.length + 1} doors, ${Math.round(text.length / 1024)} KB`);
