// Unit tests for what the update window says (src/update-page.ts): every step
// has a way out until the app is closing, and text from outside stays text.
//
//   node --test --import tsx apps/desktop/scripts/update-page.test.mjs   (from the repository root)
import assert from "node:assert/strict";
import { test } from "node:test";

import { byHandView, checkingView, downloadingView, failedView, installingView, lookingView, newestView, offerView, updatePage } from "../src/update-page.ts";

const presses = (view) => view.buttons.map(({ press }) => press);
const MB = 1024 * 1024;

test("every step but the last can be left, and has at most one main button, at the end", () => {
  const views = [lookingView(), newestView("1.0.0"), offerView("1.1.0"), byHandView("1.1.0"), checkingView("1.1.0"), downloadingView("1.1.0", MB, 2 * MB, null),
    ...["check-failed", "check-for-updates-failed", "download-failed"].map((kind) => failedView(kind, "1.1.0", "1.0.0"))];
  for (const view of views) {
    assert.ok(presses(view).includes("later"), view.title);
    const main = view.buttons.filter((button) => button.main);
    assert.ok(main.length <= 1 && (main.length === 0 || view.buttons.at(-1).main), view.title);
  }
  assert.deepEqual(presses(installingView("1.1.0", false)), []);
});

test("the offer names a room at work, and the longer wait on Windows", () => {
  assert.equal(offerView("1.1.0").note, undefined);
  assert.equal(offerView("1.1.0", { atWork: "A room is still working." }).note, "A room is still working.");
  assert.match(offerView("1.1.0", { windows: true }).line, /a few minutes/);
  assert.doesNotMatch(offerView("1.1.0").line, /minutes/);
});

test("a download shows how far it is, and no more than all of it", () => {
  const half = downloadingView("1.1.0", 30 * MB, 60 * MB, "about 10 seconds left");
  assert.deepEqual([half.percent, half.amount, half.time], [50, "30 of 60 MB", "about 10 seconds left"]);
  assert.equal(downloadingView("1.1.0", 5, 0, null).percent, 0);
  assert.equal(downloadingView("1.1.0", 70 * MB, 60 * MB, null).percent, 100);
});

test("a failed check can be tried again, a failed download leads to the page, and both say what goes on running", () => {
  assert.deepEqual(presses(failedView("check-failed", "1.1.0", "1.0.0")), ["later", "download-page", "try-again"]);
  assert.deepEqual(presses(failedView("check-for-updates-failed", "1.0.0", "1.0.0")), ["later", "try-again"]);
  assert.deepEqual(presses(failedView("download-failed", "1.1.0", "1.0.0")), ["later", "download-page"]);
  for (const kind of ["check-failed", "download-failed"]) assert.match(failedView(kind, "1.1.0", "1.0.0", "Reason: x").line, /keep 1\.0\.0/);
});

test("the page sets what it is given as text", () => {
  const html = updatePage("dark", {}, { icon: "", edged: true });
  assert.doesNotMatch(html, /innerHTML|insertAdjacentHTML|document\.write/);
  assert.match(html, /<body class="is-edged">/);
});

test("a failure says why in a few words: no checksums, no raw data, nothing endless", () => {
  const note = (reason) => failedView("download-failed", "1.1.0", "1.0.0", reason).note;
  assert.equal(note(`Reason: ERR_CHECKSUM_MISMATCH: sha512 checksum mismatch, expected ${"a".repeat(88)}, got ${"b".repeat(88)}`), "Reason: ERR_CHECKSUM_MISMATCH: sha512 checksum mismatch");
  assert.equal(note('Reason: ERR_UPDATER_INVALID_SIGNATURE: New version 1.1.0 is not signed by the application owner: publisherNames: Some One, raw info: {'),
    "Reason: ERR_UPDATER_INVALID_SIGNATURE: New version 1.1.0 is not signed by the application owner");
  assert.equal(note("Reason: HTTP 404: Not Found"), "Reason: HTTP 404: Not Found");
  assert.equal(note(`Reason: ${"x".repeat(900)}`).length, 140);
});

// The window is dragged by its whole page, and what lies over the buttons in that turns a press on them into a drag:
// with a real mouse only, so no script that presses notices.
test("nothing laid over the page drags the window in place of its buttons", () => {
  const page = updatePage("dark", {}, { icon: "", edged: true });
  assert.match(page, /body\{[^}]*-webkit-app-region:drag/);
  assert.match(page, /button\{-webkit-app-region:no-drag\}/);
  const over = [...page.matchAll(/[^{}]*::(?:after|before)\{([^}]*position:fixed[^}]*)\}/g)];
  assert.ok(over.length > 0);
  for (const [rule, says] of over) assert.match(says, /-webkit-app-region:none/, rule);
});
