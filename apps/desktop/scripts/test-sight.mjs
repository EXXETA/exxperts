// Stands in for what the system says about the screen (src/sight.ts), for the
// check and for pictures: the windows and their parts come from the JSON file
// in EXXPERTS_TEST_SCREEN, read anew at each question. Each question is noted
// in EXXPERTS_TEST_ASKED, where one is named.
//
// "copied": how often something was copied so far.
// "allowed": false plays a Mac whose person hasn't said yes yet.
//
// "silent": it says nothing of the windows in an area, as where scripts are forbidden or the system takes too long.
//
// "soon" on a window: a browser whose page isn't described yet.
//
//   { "allowed"?: bool, "windows": [{ id, app, title, x, y, width, height, parts: [rect], pieces: [{ ...rect, words, secret? }] }], "words": [{ ...rect, words }] }
import fs from "node:fs";
import readline from "node:readline";

const at = (rect, x, y) => x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
const meets = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

// Like Windows' PowerShell, it loses what comes before it listens, and says so with an empty line.
const lost = () => process.stdin.read();
process.stdin.on("readable", lost);
await new Promise((listens) => setTimeout(listens, 300));
process.stdin.off("readable", lost);
console.log();

for await (const line of readline.createInterface({ input: process.stdin })) {
  const { n, do: what, x, y, area, window } = JSON.parse(line);
  if (process.env.EXXPERTS_TEST_ASKED) fs.appendFileSync(process.env.EXXPERTS_TEST_ASKED, `${JSON.stringify({ what, x, y, area, window })}\n`);
  const { windows, words, allowed = true, copied = 1, silent = false } = JSON.parse(fs.readFileSync(process.env.EXXPERTS_TEST_SCREEN, "utf8"));
  let is = null;
  if (what === "under") {
    const found = windows.find((each) => at(each, x, y));
    if (found) {
      const { parts = [], pieces: _, soon, ...rest } = found;
      is = { window: rest, soon, chain: soon ? [] : parts.filter((part) => at(part, x, y)).sort((a, b) => a.width * a.height - b.width * b.height) };
    }
  } else if (what === "read" && !silent) {
    is = [];
    for (const { parts: _, pieces = [], ...rest } of windows.filter((each) => meets(each, area))) {
      is.push({ ...rest, pieces: !rest.soon && (window === null || window === rest.id) ? pieces.filter((piece) => meets(piece, area)) : [] });
      if (rest.id === window) break;
    }
  } else if (what === "words") is = words ?? null;
  else if (what === "over") is = windows.slice(0, windows.findIndex((each) => each.app === "exxperts") + 1).map(({ x, y, width, height }) => ({ x, y, width, height }));
  else if (what === "copied") is = copied;
  else if (what === "allowed" || what === "ask") is = allowed;
  console.log(JSON.stringify({ n, is }));
}
