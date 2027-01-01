#!/usr/bin/env node
// Smoke for the menu of the shell's icon and the small window for a question,
// in the built app with its own server, made-up rooms and a scripted AI:
// a question from the small window is answered in it, an answer that lands
// after it closed is news in the menu, the question before an update says
// when a room is at work, a room open in the app too has both, a page beside
// the app's own gets nothing of the shell, keys another program has make way
// for free ones, every press that can't be the keys is told why, and a room that can't open there opens in the app with the
// question in its box. The door on the screen shows what its room does.
//
//   npm run smoke:rooms-menu   (in apps/desktop; the repository installed and built; on Linux without a screen under xvfb-run)
import assert from "node:assert/strict";
import path from "node:path";
import { shellWithRooms, steps, textOf, until } from "./shell-with-rooms.mjs";

// The AI: what it says to a message that holds the word, `held` until it is let go.
let letGo, letPlumsGo, newVersion = false;
const held = new Promise((resolve) => { letGo = resolve; }), heldPlums = new Promise((resolve) => { letPlumsGo = resolve; });
const answers = [["tram", "Tram 28 goes there."], ["cake", "The cake is noted.", held], ["roses", "Cut them in March."], ["plums", "Plums keep a week.", heldPlums], ["quinces", { site: "https://quinces.example.com/jelly" }], ["ferry", "The ferry leaves at nine."]];
const { step, done } = steps("rooms menu smoke");
const { shell, page, port, home, menu, press, ask, closeWindow, end } = await shellWithRooms({
  name: "rooms-menu",
  rooms: [["Garden", "garden"], ["Recipes", "recipes"], ["Travel", "travel"]],
  // Of two that want the same keys the second can't have them as the app starts, as where another program was faster.
  kept: { "ask-keys.json": { keys: "Control+Shift+F9" }, "point-keys.json": { keys: "Control+Shift+F9" } },
  // A new version once the test offers one.
  feed: () => (newVersion ? { tag_name: "v99.0.0" } : null),
  answer: async (messages) => {
    const words = messages.filter(({ role }) => role === "user").map(({ content }) => textOf(content)).join("\n");
    // The newest question decides: the ones before it go along.
    const [, say, wait] = answers.filter(([word]) => words.includes(word)).sort(([one], [other]) => words.lastIndexOf(other) - words.lastIndexOf(one))[0] ?? [, "Done."];
    await wait;
    return say;
  },
});
try {
  // Where a computer can protect a room, it would open the page about quinces without a question.
  const mode = "/api/persistent-agents/recipes/bash-settings";
  await ask(mode, "PUT", { autoApprove: false, protection: await page.evaluate(async (from) => (await (await fetch(from)).json()).protection, mode) });
  const small = async () => {
    await press("Ask a Room…");
    const win = await until("the small window", () => shell.windows().find((each) => each.url().endsWith("/ask.html")));
    await win.waitForSelector(".ask-room.is-chosen");
    return win;
  };
  // What the update window asks before an update, answered with "Later".
  const updateQuestion = async () => {
    newVersion = true;
    await shell.evaluate(({ app: running }) => { running.emit("open-url", { preventDefault: () => {} }, "exxperts://update"); });
    const win = await until("the question before the update", async () => {
      for (const each of shell.windows()) if (await each.locator("body.offer #title").count().catch(() => 0)) return each;
      return null;
    });
    assert.ok(await (await shell.browserWindow(win)).evaluate((asked) => asked.isVisible()), "it can be seen, with the app's own window closed too");
    const [title, line, note] = await Promise.all(["#title", "#state", "#note"].map((part) => win.locator(part).textContent()));
    // A press is a navigation the shell cancels: nothing waits for it here.
    await win.evaluate(() => { document.querySelector('[data-press="later"]').click(); });
    await until("the update window gone", () => win.isClosed());
    return { title, line, note };
  };
  const gone = (win) => until("the small window gone", () => win.isClosed());

  await step("the window's data is in the scratch folder, not beside a person's own", async () => {
    assert.equal(await shell.evaluate(({ app: running }) => running.getPath("userData")), path.join(home, "window-data"));
  });

  await closeWindow();
  await step("the menu has the rooms, each with its door", async () => {
    const rooms = await until("the rooms in the menu", async () => { const items = await menu(); return items.some(({ label }) => label === "Travel") && items; });
    assert.deepEqual(rooms.filter(({ door }) => door === 20).map(({ label }) => label).sort(), ["Garden", "Recipes", "Travel"]);
  });

  await step("a question from the small window is answered in it, in the room named", async () => {
    const win = await small();
    await win.keyboard.type("@trav");
    await win.keyboard.press("Enter");
    await win.keyboard.type("Which tram goes to the castle?");
    await win.keyboard.press("Enter");
    await win.getByText("Tram 28 goes there.").waitFor();
    assert.equal(await win.locator("html.small-window").count(), 1);
    assert.equal(await win.locator(".sidebar:visible").count(), 0);
    // The window may be gone before the key is let go.
    await win.keyboard.press("Escape").catch(() => {});
    await gone(win);
  });

  await step("a room open in the app shows the question and the answer there too, and Ctrl+O goes to it", async () => {
    await press("Travel");
    await until("the room in the app", () => page.url().endsWith("#/room/travel"));
    await page.getByText("Tram 28 goes there.").waitFor();
    const win = await small();
    await win.keyboard.type("When does the ferry leave?");
    await win.keyboard.press("Enter");
    await win.getByText("The ferry leaves at nine.").waitFor();
    await page.getByText("The ferry leaves at nine.").waitFor();
    // On a Mac copy and paste went dead when a press brought the app to the front while the small window had the keys: the
    // pressed window has to take them in that very moment. The moment is played here; what the system makes of it isn't seen.
    const taken = await shell.evaluate(async ({ app: running, BrowserWindow, screen }) => {
      const all = BrowserWindow.getAllWindows().filter((each) => each.isVisible());
      const asked = all.find((each) => each.webContents.getURL().includes("small")), main = all.find((each) => each !== asked);
      const other = new BrowserWindow({ x: 700, y: 500, width: 200, height: 200 });
      const names = new Map([[asked, "small"], [main, "main"], [other, "other"]]);
      const before = main.getBounds();
      const stood = asked.getBounds();
      main.setBounds({ x: 0, y: 0, width: 600, height: 500 });
      asked.setBounds({ x: 100, y: 50, width: 400, height: 400 });
      await new Promise((resolve) => setTimeout(resolve, 300));
      const real = { point: screen.getCursorScreenPoint, held: BrowserWindow.getFocusedWindow };
      const got = [];
      for (const win of names.keys()) win.focus = () => got.push(names.get(win));
      const played = (held, x, y) => {
        got.length = 0;
        BrowserWindow.getFocusedWindow = () => held;
        screen.getCursorScreenPoint = () => ({ x, y });
        running.emit("did-become-active");
        return got.join();
      };
      const said = { main: played(asked, 50, 30), small: played(asked, 300, 200), other: played(asked, 800, 600), own: played(main, 800, 600), nobody: played(null, 50, 30) };
      other.hide();
      said.hidden = played(asked, 800, 600);
      for (const win of names.keys()) delete win.focus;
      BrowserWindow.getFocusedWindow = real.held;
      screen.getCursorScreenPoint = real.point;
      main.setBounds(before);
      asked.setBounds(stood);
      other.destroy();
      return said;
    });
    assert.deepEqual(taken, { main: "main", small: "small", other: "other", own: "", nobody: "", hidden: "main" });
    await win.keyboard.press("ControlOrMeta+o").catch(() => {});
    await gone(win);
    assert.ok(page.url().endsWith("#/room/travel"));
    await page.evaluate(() => window.exxpertsRooms.allRooms());
    await closeWindow();
  });

  await step("an answer that lands after the small window closed is news in the menu", async () => {
    const win = await small();
    await win.keyboard.type("@rec");
    await win.keyboard.press("Enter");
    await win.keyboard.type("Note the cake");
    await win.keyboard.press("Enter");
    await win.getByRole("button", { name: /^Stop/ }).first().waitFor();
    await win.getByRole("button", { name: "Close", exact: true }).click();
    await gone(win);
    const says = async () => (await page.evaluate(() => window.exxpertsRooms.rows([]))).find(({ id }) => id === "recipes");
    await until("the room at work", async () => (await says()).door === "works");
    const question = await updateQuestion();
    assert.equal(question.title, "exxperts 99.0.0 is here");
    assert.match(question.line, /stay as they are\.$/);
    assert.equal(question.note, "A room is still working and will be interrupted.");
    letGo();
    // The server says so: the shell's own look comes only once a minute.
    const from = Date.now();
    await until("its answer as news in the menu", async () => (await menu()).some(({ label, sublabel }) => label === "Recipes" && sublabel === "New answer"));
    assert.ok(Date.now() - from < 8_000, `it took ${Date.now() - from} ms`);
    console.log(`       told after ${Date.now() - from} ms`);
  });

  await step("with no room at work, the question before an update has no word of one", async () => {
    assert.equal((await updateQuestion()).note, "");
  });

  await step("a page beside the app's own gets nothing of the shell", async () => {
    const [beside] = await Promise.all([shell.waitForEvent("window"), page.evaluate(() => { window.open("/ask.html"); })]);
    await beside.waitForLoadState();
    const got = await beside.evaluate(() => window.exxpertsShell?.settings().then(() => "an answer", () => "refused") ?? "no shell");
    assert.notEqual(got, "an answer");
    await beside.evaluate(() => window.exxpertsShell?.ask.openInApp("garden"));
    await beside.close();
  });

  await step("keys that were gone as the app started say so in Settings, until others are chosen", async () => {
    const row = page.locator(".settings-row").filter({ hasText: "From my screen, in any program" }), sub = row.locator(".settings-row-sub");
    await press("Settings…");
    await until("the word on it", async () => await sub.textContent() === "Ctrl+Shift+F9 is taken. Choose other keys.");
    assert.equal(await row.getByRole("switch").isChecked(), false);
    if (process.env.PICTURES) await page.screenshot({ path: path.join(process.env.PICTURES, "keys-lost.png") });
    await row.getByRole("button", { name: "Change the keys" }).click();
    await page.keyboard.press("Control+Shift+KeyJ");
    await row.getByRole("button", { name: "Change the keys, now Ctrl+Shift+J" }).waitFor();
    assert.equal(await sub.textContent(), "Lets you point at anything on the screen");
    await row.getByRole("switch").click();
    await until("the row as at first", async () => await sub.textContent() === "Ctrl+Shift+Space lets you point at anything on the screen");
    await page.evaluate(() => window.exxpertsShell.setAskKeys(null));
    await page.keyboard.press("Escape");
  });

  await step("keys another program has make way for free ones, and every press that can't be the keys is told why", async () => {
    await press("Settings…");
    const row = page.locator(".settings-row").filter({ hasText: "Ask a room from any program" });
    const keys = row.getByRole("switch"), button = row.getByRole("button"), says = (words) => row.getByText(words, { exact: true }).waitFor();
    await keys.waitFor();
    // Other programs, played by the test: they have these keys, or all.
    const others = (have) => shell.evaluate(({ globalShortcut }, taken) => {
      globalThis.realRegister ??= globalShortcut.register;
      globalShortcut.register = (each, pressed) => taken !== "all" && !taken.includes(each) && globalThis.realRegister.call(globalShortcut, each, pressed);
    }, have);
    const now = () => page.evaluate(async () => (await window.exxpertsShell.settings()).askKeys);

    await others("all");
    await keys.click();
    await row.getByText(/ is taken\. Choose other keys\.$/).waitFor();
    assert.equal(await keys.isChecked(), false);
    // The next press counts at once, and each that can't be the keys says why.
    await page.keyboard.press("e");
    await says("Other programs need E. Hold Ctrl+Shift with it.");
    await page.keyboard.press("Control+e");
    await says("Other programs need Ctrl+E. Hold Ctrl+Shift with it.");
    await page.keyboard.press("Control+Alt+e");
    await says("Ctrl+Alt types signs such as € and @. Hold Ctrl+Shift instead.");
    if (process.env.PICTURES) await page.screenshot({ path: path.join(process.env.PICTURES, "keys-why.png") });
    await page.keyboard.press("Control+Shift+ArrowUp");
    await says("That key can't be used. Hold Ctrl+Shift and press a letter, a number or Space.");
    // What is held shows. Another program's key never gets here: then its place says so.
    await page.keyboard.down("Control");
    await page.keyboard.down("Alt");
    assert.equal(await button.textContent(), "Ctrl+Alt …");
    await page.keyboard.up("Alt");
    await page.keyboard.up("Control");
    await row.getByText(/^Nothing came with Ctrl\+Alt\./).waitFor();
    await page.keyboard.press("Control+Shift+j");
    await says("Ctrl+Shift+J is taken. Choose other keys.");
    await others([]);
    // Alt alone opens no menu and doesn't end the choice.
    await page.keyboard.press("Alt");
    await page.keyboard.press("Control+Shift+j");
    await row.getByRole("button", { name: "Change the keys, now Ctrl+Shift+J" }).waitFor();
    assert.equal(await now(), "Control+Shift+J");

    // Others that are taken leave the ones before.
    await others("all");
    await button.click();
    await page.keyboard.press("Control+Shift+k");
    await says("Ctrl+Shift+K is taken. Choose other keys.");
    await page.keyboard.press("Escape");
    assert.equal(await now(), "Control+Shift+J");

    // Turned on again with the suggested ones taken: the next that are free.
    await keys.click();
    await until("the keys off", async () => (await now()) === null);
    await others(["Control+Alt+Space"]);
    await keys.click();
    await says("Another program has Ctrl+Alt+Space. Ctrl+Alt+Shift+Space is free and works now.");
    if (process.env.PICTURES) await page.screenshot({ path: path.join(process.env.PICTURES, "keys-found.png") });
    assert.equal(await now(), "Control+Alt+Shift+Space");
    await keys.click();
    await until("the keys off", async () => (await now()) === null);
    await others([]);
    assert.equal(await page.evaluate(() => window.exxpertsShell.setAskKeys("Control+C")), false);
    await page.keyboard.press("Escape");
  });

  await step("a room that can't open in the small window opens in the app, with the question in its box", async () => {
    const win = await small();
    await win.route("**/api/persistent-agents/garden/**", (route) => route.abort());
    await win.keyboard.type("@gard");
    await win.keyboard.press("Enter");
    await win.keyboard.type("When do I cut the roses?");
    await win.keyboard.press("Enter");
    await gone(win);
    await until("the question in the app's window", () => page.locator("textarea").evaluateAll((boxes) => boxes.some(({ value }) => value === "When do I cut the roses?")));
    await until("the room's address", () => page.url().endsWith("#/room/garden"));
  });

  await step("the door on the screen shows what its room does, as the doors in the app do", async () => {
    await press("Keep a Door on the Screen");
    const door = await until("the door", async () => { for (const win of shell.windows()) if (win.url().startsWith("data:") && await win.title().catch(() => "") === "Door on the screen") return win; return null; });
    // What it says stands in the picture itself.
    const shows = () => door.evaluate(() => { const { src, naturalWidth } = document.querySelector("img"), drawn = src.startsWith("data:image/svg") && naturalWidth > 0 ? decodeURIComponent(src) : ""; return drawn && { says: /data-says="(\w+)"/.exec(drawn)?.[1] ?? "shut", runs: drawn.includes("@keyframes run"), title: document.querySelector("button").title }; });
    const comes = async (says) => {
      await until(`the door that says: ${says}`, async () => (await shows())?.says === says).catch(async (error) => {
        const rooms = await page.evaluate(async () => (await window.exxpertsRooms.rows([])).map(({ id, door: does, says: words }) => [id, does, words])), last = await page.evaluate(async () => (await (await fetch("/api/persistent-agents/recipes/status")).json()).lastMessage);
        throw new Error(`${error.message}; it shows ${JSON.stringify(await shows())}, the rooms are ${JSON.stringify(rooms)}, the last words in Recipes ${JSON.stringify(last)}`);
      });
      const { runs, title } = await shows();
      assert.equal(runs, says === "works", "only the light of a room at work moves");
      if (process.env.PICTURES) await door.screenshot({ path: path.join(process.env.PICTURES, `door-${says}.png`), omitBackground: true, scale: "device" });
      return title;
    };
    const asks = async (words) => {
      const win = await small();
      await win.keyboard.type("@rec");
      await win.keyboard.press("Enter");
      await win.keyboard.type(words);
      await win.keyboard.press("Enter");
      await win.getByRole("button", { name: /^Stop/ }).first().waitFor();
      await win.getByRole("button", { name: "Close", exact: true }).click();
      await gone(win);
    };
    await closeWindow();
    await asks("How long do plums keep?");
    await comes("works");
    letPlumsGo();
    assert.equal(await comes("news"), "Recipes: New answer\nAsk Recipes about your screen");
    // Read in the app it shuts, though the app's window is in front.
    await press("Recipes");
    assert.equal(await comes("shut"), "Ask Recipes about your screen");
    // Another look of the room is on it at once, though nothing else happens in the room.
    const picture = () => door.evaluate(() => document.querySelector("img").src), before = await picture();
    await page.locator(".topbar button.room-name-button").click();
    await page.getByRole("button", { name: "Change picture", exact: true }).click();
    await page.locator(".door-editor").getByRole("button", { name: "Purple", exact: true }).click();
    await page.locator(".door-editor").getByRole("button", { name: "Save", exact: true }).click();
    await until("the purple door", async () => await picture() !== before);
    await page.keyboard.press("Escape");
    await page.evaluate(() => window.exxpertsRooms.allRooms());
    await asks("Look up the quinces");
    assert.equal(await comes("waits"), "Recipes: Waits for you\nAsk Recipes about your screen", "never what it asks");
    // Another room's door is that room's, whatever this one waits for.
    const win = await small();
    await win.keyboard.type("@trav");
    await win.keyboard.press("Enter");
    await until("Travel's door", async () => (await shows())?.title === "Ask Travel about your screen");
    await comes("shut");
    await press("Keep a Door on the Screen");
    await until("no door", () => door.isClosed());
  });
} finally {
  await end();
}
done();
