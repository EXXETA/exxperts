// The shell's ways, its menus, windows and settings, are for the window's own page alone: a frame in it gets none of them,
// and what comes from one is not answered.
//
//   node --test --import tsx apps/desktop/scripts/frame-shell.test.mjs   (from the repository root)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const src = path.resolve(import.meta.dirname, "../src");
const files = fs.readdirSync(src, { recursive: true }).filter((name) => /\.ts$/.test(name)).map((name) => ({ name, text: fs.readFileSync(path.join(src, name), "utf8") }));

test("no window gives its frames the shell's ways", () => {
  for (const { name, text } of files) assert.ok(!/nodeIntegrationInSubFrames|nodeIntegration:\s*true|contextIsolation:\s*false|webSecurity:\s*false/.test(text), `${name} opens a window to its frames`);
});

test("every way asks who calls, and answers the window's own page only", () => {
  const main = files.find(({ name }) => name === "main.ts").text;
  assert.match(main, /event\.senderFrame === win\.webContents\.mainFrame && isAppOrigin\(event\.senderFrame\.url\)/);
  let ways = 0;
  for (const { name, text } of files) {
    for (const [, way, at] of text.matchAll(/ipcMain\.(?:on|handle)\(\s*("[^"]+"|name)(?=([\s\S]{0,260}))/g)) {
      ways += 1;
      assert.match(at, /\b(?:from|roomWindowOf|mine|fromApp)\(/, `${name}: ${way} doesn't ask who calls`);
    }
  }
  assert.ok(ways >= 10, `found ${ways} ways`);
});
