// A page's open files are kept before the page ends (src/page-kept.ts): a large one is waited for as long as the page
// answers, a page that hangs is not.
//
//   node --test --import tsx apps/desktop/scripts/page-kept.test.mjs   (from the repository root)
import assert from "node:assert/strict";
import { test } from "node:test";

import keptModule from "../src/page-kept.ts";

const { pageKept } = keptModule;

const after = (ms, value) => new Promise((resolve) => setTimeout(() => resolve(value), ms));
/** A page that keeps its files after `keeps` ms, and answers anything else after `answers` ms. */
const page = (keeps, answers) => ({ executeJavaScript: (asked) => (asked.includes("exxpertsFilesSaved") ? after(keeps, true) : after(answers, true)) });
const took = async (one, longest = 2_000) => {
  const begun = Date.now();
  await pageKept(one, 50, longest);
  return Date.now() - begun;
};

test("a page with nothing to keep is not waited for", async () => assert.ok((await took(page(0, 0))) < 50));

test("a large file is waited for, however often the page has to be asked", async () => {
  const ms = await took(page(400, 5));
  assert.ok(ms >= 395 && ms < 700, `${ms} ms`);
});

test("a page that hangs, or fails, is not waited for", async () => {
  assert.ok((await took(page(1_500, 1_500))) < 400);
  assert.ok((await took({ executeJavaScript: () => Promise.reject(new Error("gone")) })) < 50);
});

test("no page is waited for without end", async () => assert.ok((await took(page(1_500, 5), 200)) < 500));
