// Unit tests for what the shell's text windows show of a sign-in address
// (src/window-text.ts), and for the windows themselves (src/health.ts) on a
// stand-in electron, server folder and update feed. Every token is invented.
//
//   node --test --import tsx apps/desktop/scripts/window-text.test.mjs   (from the repository root)
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import Module, { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { maskTokens } from "../src/window-text.ts";

const TOKEN = "invented-sign-in-word";

test("an address with a token alone keeps all but its value", () => {
  assert.equal(
    maskTokens(`ERR_CONNECTION_REFUSED (-102) loading 'http://localhost:8787/auth/session?token=${TOKEN}'`),
    "ERR_CONNECTION_REFUSED (-102) loading 'http://localhost:8787/auth/session?token=[redacted]'",
  );
});

test("the parameters beside the token stay", () => {
  assert.equal(
    maskTokens(`loading 'http://localhost:8787/auth/session?from=tray&token=${TOKEN}&room=harbor#top' failed`),
    "loading 'http://localhost:8787/auth/session?from=tray&token=[redacted]&room=harbor#top' failed",
  );
});

test("a token with encoded signs goes whole", () => {
  assert.equal(
    maskTokens("loading 'http://localhost:8787/auth/session?token=in%26vented%20%27one%27(2)%23x'"),
    "loading 'http://localhost:8787/auth/session?token=[redacted]'",
  );
});

test("a token with the signs encoding leaves goes whole", () => {
  assert.equal(
    maskTokens("Open http://localhost:8787/auth/session?token=it's-invented!(*~) to sign in"),
    "Open http://localhost:8787/auth/session?token=[redacted] to sign in",
  );
});

test("an address encoded inside another one shows no token", () => {
  assert.equal(
    maskTokens(`GET /open?next=%2Fauth%2Fsession%3Ftoken%3D${TOKEN} answered 500`),
    "GET /open?next=%2Fauth%2Fsession%3Ftoken%3D[redacted] answered 500",
  );
});

test("a link that goes once shows no code", () => {
  assert.equal(maskTokens("loading 'http://localhost:8787/auth/session?open=my2.dc68.8144' failed"), "loading 'http://localhost:8787/auth/session?open=[redacted]' failed");
});

test("two addresses in one text are both masked", () => {
  assert.equal(
    maskTokens(`'/auth/session?token=${TOKEN}' then "/auth/session?token=second-invented"`),
    "'/auth/session?token=[redacted]' then \"/auth/session?token=[redacted]\"",
  );
});

test("a log tail keeps its lines", () => {
  assert.equal(
    maskTokens(`exxperts running at http://localhost:8787\nOpen this link once to sign a browser in:\nhttp://localhost:8787/auth/session?token=${TOKEN}\n\n{"level":40,"msg":"stopping","url":"/auth/session?token=${TOKEN}"}`),
    "exxperts running at http://localhost:8787\nOpen this link once to sign a browser in:\nhttp://localhost:8787/auth/session?token=[redacted]\n\n{\"level\":40,\"msg\":\"stopping\",\"url\":\"/auth/session?token=[redacted]\"}",
  );
});

test("a text without a token is unchanged, and so is a masked one", () => {
  for (const text of [
    "",
    "The exxperts server did not become ready on port 8787 within 60s.",
    "No auth token appeared at /Users/someone/.exxperts/app/auth-token; cannot sign the window in.",
    "ERR_CONNECTION_REFUSED (-102) loading 'http://localhost:8787/?room=harbor&view=memory'",
    "usage: 1200 tokens = 3 pages",
    "http://localhost:8787/auth/session?token=[redacted]",
  ]) assert.equal(maskTokens(text), text);
});

// The windows, on a stand-in electron. It is put in place before health.ts is
// loaded: outside the app the real package only gives a program's path.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-window-text-"));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
fs.mkdirSync(path.join(scratch, "scripts"));
fs.writeFileSync(
  path.join(scratch, "scripts", "check-install.mjs"),
  `console.log("Node ok");\nconsole.error("last sign-in: http://localhost:8787/auth/session?token=${TOKEN}");\n`,
);
process.env.EXXPERTS_DESKTOP_SERVER_ROOT = scratch;
process.env.EXXPERTS_DESKTOP_NODE = process.execPath;
process.env.EXXPERTS_DESKTOP_SCRATCH_HOME = scratch;
globalThis.fetch = async () => {
  throw new Error("no network here");
};

/** Everything a text window was given to show, in order. */
class StandInWindow {
  constructor(options) {
    this.shown = [options.title];
    this.webContents = {
      setWindowOpenHandler() {},
      on() {},
      once() {},
      executeJavaScript: async (script) => {
        this.shown.push(script);
      },
    };
  }
  on() {}
  once() {}
  setBackgroundColor() {}
  showInactive() {}
  setMenuBarVisibility() {}
  isDestroyed() {
    return false;
  }
  async loadURL(url) {
    this.shown.push(decodeURIComponent(url));
  }
}
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === "electron") return { app: { isPackaged: false, getVersion: () => "0.0.0", getPath: () => scratch }, BrowserWindow: StandInWindow, nativeTheme: { shouldUseDarkColors: false, on() {}, off() {} }, clipboard: {}, nativeImage: { createFromPath: () => ({ isEmpty: () => true, toDataURL: () => "" }) } };
  return load.call(this, request, ...rest);
};
const { plainChecks } = createRequire(import.meta.url)("../src/health-words.ts");
const { healthWords, showWhatsWrong, showTextWindow } = createRequire(import.meta.url)("../src/health.ts");

const link = `http://localhost:8787/auth/session?token=${TOKEN}`;

test("a text window shows no token in its title, its heading or its text", () => {
  const win = showTextWindow(`title ${link}`, `heading loading '${link}'`, `body ${link}\n<the last line>`);
  const shown = win.shown.join("\n");
  assert.ok(!shown.includes(TOKEN), shown);
  for (const part of ["title ", "heading loading '", "body "]) assert.ok(shown.includes(`${part}http://localhost:8787/auth/session?token=[redacted]`), part);
  assert.ok(shown.includes("&lt;the last line&gt;"));
});

test("what's wrong shows the check's output without a token", async () => {
  const shown = (await showWhatsWrong()).shown.join("\n");
  assert.ok(shown.includes("Node ok") && shown.includes("Nothing is missing or broken"), shown);
  assert.ok(shown.includes("last sign-in: http://localhost:8787/auth/session?token=[redacted]"), shown);
  assert.ok(!shown.includes(TOKEN));
});

test("what's wrong shows the last update problem without a token", async () => {
  const record = path.join(scratch, "update-problem.json");
  fs.writeFileSync(record, JSON.stringify({ at: "2026-11-28T18:03:00.000Z", version: "9.9.9", step: "check", code: "HTTP_ERROR_504", status: 504, detail: `504 Gateway Timeout ${link}` }));
  try {
    const shown = (await showWhatsWrong()).shown.join("\n");
    assert.ok(shown.includes("Reason: HTTP_ERROR_504, HTTP 504: 504 Gateway Timeout http://localhost:8787/auth/session?token=[redacted]"), shown);
    assert.ok(!shown.includes(TOKEN));
  } finally {
    fs.rmSync(record, { force: true });
  }
});

test("a problem with no code of its own shows its reason without one", async () => {
  const record = path.join(scratch, "update-problem.json");
  fs.writeFileSync(record, JSON.stringify({ at: "2026-11-28T18:09:00.000Z", version: "9.9.9", step: "download", code: "UNKNOWN", status: null, detail: "net::ERR_CONNECTION_RESET" }));
  try {
    const shown = (await showWhatsWrong()).shown.join("\n");
    assert.ok(shown.includes("\\nReason: net::ERR_CONNECTION_RESET\\n"), shown);
  } finally {
    fs.rmSync(record, { force: true });
  }
});

test("the check counts what failed and what is only optional", () => {
  assert.equal(healthWords("  \u2713 Node\n  \u2717 state\n      fix: x\n", 1).heading, "One thing needs fixing");
  assert.equal(healthWords("  \u2717 a\n  \u2717 b\n", 1).heading, "2 things need fixing");
  assert.equal(healthWords("  \u2713 Node\n", 0).lead, "Everything exxperts needs is in place.");
  assert.ok(healthWords("  ! a\n  ! b\n", 0).lead.includes("2 optional things"));
  assert.equal(healthWords("", null).heading, "exxperts could not check itself");
});

const checkSaid = (...lines) => ["exxperts install check", "  install type: clone", "  root: /opt/exxperts", "  node v22.24.0 | npm 10.9.9 | linux x64", "", ...lines].join("\n");

test("the check's lines are said plainly, what needs fixing first", () => {
  const shown = plainChecks(checkSaid(
    "Runtime and state", "  \u2713 Node v22.24.0 - requires >=20.6.0", "  \u2713 Loaded profile: standard - /home/x/.exxperts", "  \u2717 state dirs not writable by this user: /home/x/.exxperts (usually left behind by a sudo'd run)", "      fix: take them back: sudo chown", "  \u2713 disk space (57 GB free)", "",
    "Clone (source install)", "  \u2713 npm 10.9.9", "  \u2713 global npm prefix writable (/opt/node22)", "",
    "Optional features", "  ! no MCP servers configured (rooms have no external connectors)", "      optional: see docs/mcp.md", "  ! a line nobody has said plainly yet", "", "1 problem(s) found, 2 warning(s).",
  ));
  assert.equal(shown, [
    "Needs fixing", "  \u2717 Your rooms can't save anything: this account may not write to /home/x/.exxperts", "      fix: sudo chown", "",
    "Optional", "  ! No connector is added yet", "      They let rooms use other apps. Add one in Settings, Connectors.", "  ! a line nobody has said plainly yet", "",
    "Working", "  \u2713 There is enough space on the disk (57 GB free)", "",
    "If someone helps you", "  Copy gives them the technical list. This is Node v22.24.0 on linux x64.",
  ].join("\n"));
});

test("a failed part of the installation keeps the check's own words and fix", () => {
  const shown = plainChecks(checkSaid("Clone (source install)", "  \u2713 npm 10.9.9", "  \u2717 runtime not built, the server will not start", "      fix: run `npm run build` from the repo root"));
  assert.ok(shown.startsWith("Needs fixing\n  \u2717 runtime not built, the server will not start\n      fix: run `npm run build`"), shown);
  assert.ok(!shown.includes("installed completely"), shown);
});

test("output that isn't the check's is shown as it is, and a line left out isn't counted", () => {
  assert.equal(plainChecks("Could not run the check: x"), "Could not run the check: x");
  assert.equal(healthWords(checkSaid("Optional features", "  ! bash not found (needed only for source installs; room commands run in Windows PowerShell)"), 0).lead, "Everything exxperts needs is in place.");
});

test("no developer's word is left in what the check prints about a copy like this one", async () => {
  const check = path.join(import.meta.dirname, "..", "..", "..", "scripts", "check-install.mjs");
  const { stdout } = spawnSync(process.execPath, [check], { encoding: "utf8" });
  const works = plainChecks(stdout).split("\nWorking\n")[1] ?? "";
  assert.ok(works.includes("Your rooms are kept in "), stdout);
  assert.doesNotMatch(works, /MCP|npm|Chromium|JS-|~\/|runtime|clone|bash/);
});
