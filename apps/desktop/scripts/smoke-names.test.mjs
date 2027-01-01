// The packed app's check (runSmoke in src/main.ts) looks at the page by its class names, and on a Mac it runs only when
// a release is packed. A name the page no longer has is found here, on every computer.
//
//   node --test --import tsx apps/desktop/scripts/smoke-names.test.mjs   (from the repository root)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const desktop = path.resolve(import.meta.dirname, "..");
const page = path.resolve(desktop, "../web-ui/src");
const read = (folder, ending) => fs.readdirSync(folder, { recursive: true }).filter((name) => ending.test(name)).map((name) => fs.readFileSync(path.join(folder, name), "utf8")).join("\n");

test("every class the packed app's check looks for is one the page draws", () => {
  const main = fs.readFileSync(path.join(desktop, "src/main.ts"), "utf8");
  const names = new Set();
  // A selector stands in a string of its own, as in querySelector(".a .b") or ["to All rooms", ".sidebar-home-btn", …]. Only names
  // of two words and more: ".deb" and the like are file endings.
  for (const [, selector] of main.matchAll(/["'`]((?:#[\w-]+ )?\.[a-z][^"'`\n]*)["'`[]/g)) for (const [, name] of selector.matchAll(/\.([a-z][a-z0-9]*(?:-[a-z0-9]+)+)(?![\w/(])/g)) names.add(name);
  for (const known of ["sidebar-home-btn", "rooms-sidebar-row", "sidebar-toggle"]) assert.ok(names.has(known), `the check's own ${known} isn't read here`);
  const drawn = read(page, /\.tsx?$/);
  const gone = [...names].filter((name) => !new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(drawn));
  assert.deepEqual(gone, [], "the page has no such class");
});
