#!/usr/bin/env node
// Smoke for light and dark in the built app, with its own server and a made-up room: what the system draws of the app (the
// Mac's window buttons at rest, its menus and questions) follows the choice in Settings, Appearance and not the computer,
// in the app's window and in a room's own, at once and at the next start.
//
//   npm run smoke:appearance   (in apps/desktop; the repository installed and built; on Linux without a screen under xvfb-run)
// It builds the shell first: another build of it in the same folder at the same time breaks the run.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { shellWithRooms, steps, until } from "./shell-with-rooms.mjs";

const { step, done } = steps("appearance-smoke");
const app = await shellWithRooms({ name: "appearance", rooms: [["Garden", "garden"]], answer: async () => "Yes." });
try {
  const { shell, page } = app;
  const worn = () => shell.evaluate(({ nativeTheme }) => nativeTheme.themeSource);
  const shown = (win) => win.evaluate(() => document.documentElement.dataset.theme);
  const theme = (label) => page.locator(".settings-overlay").getByRole("group", { name: "Theme" }).getByRole("button", { name: label, exact: true });
  // Opened once and left open: pressing in another window first would read the choice by the way.
  const openAppearance = async () => {
    if (await theme("Light").isVisible()) return;
    await page.getByRole("button", { name: "Settings", exact: true }).first().click();
    await page.locator(".settings-overlay").getByRole("button", { name: "Appearance", exact: true }).click();
    await theme("Light").waitFor();
  };
  const choose = async (label) => { await openAppearance(); await theme(label).click(); };
  const both = async (source, colour) => {
    await until(`the shell in "${source}"`, async () => await worn() === source);
    await until(`the page ${colour}`, async () => await shown(page) === colour);
  };

  await step("nobody chose: as the computer is", async () => { assert.equal(await worn(), "system"); });

  await step("a choice reaches what the system draws at once, and back to the computer's own too", async () => {
    const computer = await shown(page), other = computer === "dark" ? "Light" : "Dark";
    await choose(other);
    await both(other.toLowerCase(), other.toLowerCase());
    // The page sees only its own choice as the computer's colour here: without its word nothing would change before the window is left.
    await choose("System");
    await both("system", computer);
    await choose(computer === "dark" ? "Dark" : "Light");
    await both(computer, computer);
  });

  await step("a room's own window changes with the app's", async () => {
    await page.evaluate(() => { location.hash = "#/room/garden"; });
    await until("the room's window", async () => {
      await page.evaluate(() => window.exxpertsShell.rooms.popOut("garden"));
      return shell.windows().some((each) => each.url().includes("small&own"));
    });
    const own = shell.windows().find((each) => each.url().includes("small&own"));
    await own.locator(".composer-box textarea").first().waitFor();
    for (const label of ["Light", "Dark", "Light"]) {
      const colour = label.toLowerCase();
      await choose(label);
      await both(colour, colour);
      await until(`the room's window ${colour}`, async () => await shown(own) === colour);
    }
  });

  await step("the choice is kept for the next start", async () => {
    const folder = await shell.evaluate(({ app: running }) => running.getPath("userData"));
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(folder, "appearance.json"), "utf8")), { choice: "light" });
  });
} finally {
  await app.end();
}
done();
