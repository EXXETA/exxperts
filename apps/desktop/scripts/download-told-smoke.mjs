#!/usr/bin/env node
// Smoke for a copy of the rooms, saved in the built app with its own server (src/download-told.ts):
// while the system's save window is open the page says to choose a place and no copy counts as saved, Cancel says that
// nothing was saved, also after the page was loaded anew meanwhile, a file that can't be written is no copy, and one is
// called saved once it lies where it was chosen to be. An app that ends with the window open remembers the copy before.
//
//   npm run smoke:download-told   (in apps/desktop; the repository installed and built; on Linux without a screen under xvfb-run)
// It builds the shell first: another build of it in the same folder at the same time breaks the run.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { shellWithRooms, steps, until } from "./shell-with-rooms.mjs";

const { step, done } = steps("download-told-smoke");
const app = await shellWithRooms({ name: "download-told", rooms: [["Garden", "garden"]], answer: async () => "Yes." });
try {
  const { shell, page, home, port } = app;
  const lastFile = path.join(home, ".exxperts", "app", "last-copy.json"), last = () => (fs.existsSync(lastFile) ? fs.readFileSync(lastFile, "utf8") : null);
  const openCopy = async () => {
    if (!(await page.locator(".settings-dialog").count())) await page.getByRole("button", { name: "Settings", exact: true }).first().click();
    await page.locator(".settings-dialog-nav-item").filter({ hasText: "Privacy and data" }).click();
    await page.locator('[data-opens="copy"]').click();
    await page.locator(".settings-copy .settings-rows").first().waitFor();
  };
  const line = (words) => page.locator(".copy-line").getByText(words).waitFor();
  // The place is chosen here, so no window waits for a person; without one the system's own opens.
  await shell.evaluate(({ session }) => {
    session.defaultSession.on("will-download", (_event, item) => {
      globalThis.item = item;
      if (globalThis.place) item.setSavePath(globalThis.place);
    });
  });
  const place = (file) => shell.evaluate((_, to) => { globalThis.place = to; }, file);
  const cancel = () => shell.evaluate(() => globalThis.item.cancel());
  const press = () => page.getByRole("button", { name: "Save", exact: true }).click();
  const allSent = () => until("all of it is sent", () => page.evaluate(() => fetch("/api/copy").then((answer) => answer.json()).then(({ saving }) => saving?.state === "sent")));

  await step("with the save window open nothing is saved yet, and Cancel says that nothing was", async () => {
    await openCopy();
    await press();
    await allSent();
    await line("Choose where to keep it.");
    assert.equal(last(), null);
    await cancel();
    await line("Cancelled. Nothing was saved.");
    assert.equal(last(), null);
  });

  await step("the same for a page loaded anew meanwhile", async () => {
    await press();
    await allSent();
    await page.reload();
    await openCopy();
    await line("Choose where to keep it.");
    await cancel();
    await line("Cancelled. Nothing was saved.");
    assert.equal(last(), null);
  });

  await step("a file that can't be written is no copy", async () => {
    fs.writeFileSync(path.join(home, "no-folder"), "");
    await place(path.join(home, "no-folder", "copy.exxperts"));
    await press();
    await line("The copy couldn't be finished.");
    assert.equal(last(), null);
  });

  const file = path.join(home, "copy.exxperts");
  await step("it is saved once the file lies where it was chosen to be", async () => {
    await place(file);
    await press();
    await line(/^Saved, \d+ KB\. It is where you chose to keep it\.$/);
    const { size, kept, rooms } = JSON.parse(last());
    assert.deepEqual([size, kept, rooms], [fs.statSync(file).size, true, 1]);
  });

  await step("an app that ends with the save window open remembers the copy before", async () => {
    const before = last(), child = shell.process(), ended = new Promise((resolve) => child.once("exit", resolve));
    await place(null);
    await press();
    await allSent();
    await shell.evaluate(({ app: running }) => running.quit()).catch(() => {});
    await Promise.race([ended, new Promise((_, reject) => setTimeout(() => reject(new Error(`it doesn't end (port ${port})`)), 20_000))]);
    assert.equal(last(), before);
  });
} finally {
  await app.end();
}
done();
