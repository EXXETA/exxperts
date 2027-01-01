// Unit tests for the frame of the shell's own pages (src/shell-page.ts): what
// outside text can do on one, what a page may load, and both themes.
//
//   node --test --import tsx apps/desktop/scripts/shell-page.test.mjs   (from the repository root)
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { test } from "node:test";

import { BLUE_DOOR } from "../src/doors.ts";
import { COLOURS, shellPage, shownHtml, startPage, textPage } from "../src/shell-page.ts";

const HOSTILE = `</pre></title><script>alert(1)</script><img src=x onerror=alert(1)>" onclick="alert(1) token=invented-word`;
const page = (theme = "light") => textPage({
  title: HOSTILE, heading: HOSTILE, lead: HOSTILE, steps: [HOSTILE], details: HOSTILE, detailsLabel: HOSTILE,
  buttons: [{ press: HOSTILE, label: HOSTILE, main: true }],
}, theme, {});

test("outside text stays text, wherever it stands on the page, and shows no token", () => {
  assert.equal(shownHtml(`<b a="1">&</b>`), "&lt;b a=&quot;1&quot;&gt;&amp;&lt;/b&gt;");
  for (const html of [page(), startPage(HOSTILE, "light", {}, "")]) {
    assert.equal(html.match(/<script>/g).length, 1, "only the page's own script");
    assert.ok(!html.includes("<img src=x"));
    assert.ok(!html.includes(`" onclick="`));
    assert.ok(!html.includes("invented-word") && html.includes("token=[redacted]"));
  }
});

test("the text windows show the app's icon, with the sign for what is going on, and the door where there is none", () => {
  const words = { title: "a", heading: "a", details: "a", detailsLabel: "a", buttons: [], door: "is-working" };
  const html = textPage({ ...words, icon: "data:image/png;base64,AAAA" }, "light", {});
  assert.match(html, /<div class="door is-working" id="door"[^>]*><div class="icon"><img src="data:image\/png;base64,AAAA"/);
  assert.ok(html.includes('class="sign works"') && !html.includes(BLUE_DOOR));
  assert.ok(textPage(words, "light", {}).includes(BLUE_DOOR));
});

test("a page may run its own script and load nothing from anywhere", () => {
  const html = page();
  const policy = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  const script = /<script>([\s\S]*)<\/script>/.exec(html)[1];
  assert.ok(policy.startsWith("default-src 'none'; "));
  assert.ok(policy.includes(`script-src 'sha256-${createHash("sha256").update(script).digest("base64")}'`));
  assert.ok(!/https?:|\*|unsafe-eval|script-src[^;]*unsafe-inline/.test(policy), policy);
});

test("a page opens in the theme it is given and carries both", () => {
  for (const theme of ["light", "dark"]) {
    const html = page(theme);
    assert.ok(html.includes(`<html lang="en" data-theme="${theme}">`));
    for (const each of Object.values(COLOURS)) assert.ok(html.includes(`--canvas:${each.canvas}`));
  }
});

test("the colours are the app's", () => {
  const themes = { dark: "", light: "" };
  for (const file of ["01-base.css", "60-calm.css"]) {
    const styles = fs.readFileSync(new URL(`../../web-ui/src/styles/${file}`, import.meta.url), "utf8");
    const split = styles.indexOf(':root[data-theme="light"] {');
    themes.dark += styles.slice(0, split);
    themes.light += styles.slice(split);
  }
  const names = { waits: "input-needed", text: "text", soft: "text-soft", muted: "text-muted", line: "border-soft", main: "action-primary-bg", mainHover: "action-primary-hover-bg", mainText: "action-primary-fg", good: "success" };
  for (const theme of ["light", "dark"]) {
    for (const [ours, theirs] of Object.entries(names)) {
      assert.equal(COLOURS[theme][ours], new RegExp(`--exx-${theirs}: (#[0-9a-f]{6});`).exec(themes[theme])?.[1], `${theme} ${ours}`);
    }
    for (const [ours, theirs] of [["canvas", "ground"], ["card", "raised"]]) {
      assert.equal(COLOURS[theme][ours], new RegExp(`--calm-${theirs}: (#[0-9a-f]{6});`).exec(themes[theme])?.[1], `${theme} ${ours}`);
    }
  }
});

test("words read at 4.5 to 1 on their ground in both themes", () => {
  const light = (hex) => {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
  for (const [theme, c] of Object.entries(COLOURS)) {
    for (const ground of ["canvas", "card"]) for (const words of ["text", "soft", "muted", "good", "warn", "bad"]) assert.ok(ratio(c[words], c[ground]) >= 4.5, `${theme} ${words} on ${ground}`);
    assert.ok(ratio(c.waitsText, c.waits) >= 4.5, `${theme} the sign on the door`);
    for (const ground of ["main", "mainHover"]) assert.ok(ratio(c.mainText, c[ground]) >= 4.5, `${theme} ${ground}`);
  }
});

test("a missing font or word mark leaves words in the system's type", () => {
  const html = startPage("Starting", "dark", { 400: "" }, "");
  assert.ok(!html.includes("@font-face"));
  assert.ok(html.includes(`<div class="logo-words">exxperts</div>`));
});

test("the start window has the app's five doors, and every drawing names its colours for itself", () => {
  const html = startPage("Starting", "light", {}, "");
  assert.equal(html.match(/<svg width=/g).length, 5);
  assert.deepEqual([...html.matchAll(/<text [^>]*>([^<]+)<\/text>/g)].map(([, letter]) => letter).join(""), "ROOMS");
  const ids = [...html.matchAll(/ id="(door\d[^"]*)"/g)].map(([, id]) => id);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, used] of html.matchAll(/url\(#([^)]+)\)/g)) assert.ok(ids.includes(used), used);
});
