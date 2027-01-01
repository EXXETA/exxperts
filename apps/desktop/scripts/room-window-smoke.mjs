#!/usr/bin/env node
// Smoke for the app's menus and a room's window of its own in the built app, with its own server, made-up rooms and a
// scripted AI: the menus are the page's with each room's door, "Open room in new window" opens one window for each room
// and rests while one of those is in front, a message written there stands in both, the pin and "Keep in Front" say the same,
// the room uses its whole window at any size, what was begun in the message box goes along into the window and back, and
// the computer is told of an answer, a question and a reminder once, and of none that stands in the window before the person,
// and the app's icon has the number of rooms with something new.
//
//   npm run smoke:room-window   (in apps/desktop; the repository installed and built; on Linux without a screen under xvfb-run)
// It builds the shell first: another build of it in the same folder at the same time breaks the run.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { shellWithRooms, steps, until } from "./shell-with-rooms.mjs";
import { rightAtEverySize } from "./window-sizes.mjs";

const preload = fileURLToPath(new URL("../dist/preload.js", import.meta.url));
const { step, done } = steps("room-window-smoke");
/** What the AI was sent. */
const toldAi = [];
/** How long the AI takes, so the app's window sees the room at work. */
let thinks = 0;
/** What a Mac says of the windows (test-sight.mjs): one that lies over the app's own, or beside it. */
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-windows-")), screenFile = path.join(scratch, "screen.json");
const over = (x) => fs.writeFileSync(screenFile, JSON.stringify({ windows: [{ id: 1, app: "Letters", x, y: 0, width: 1200, height: 800 }, { id: 2, app: "exxperts", x: 0, y: 0, width: 1200, height: 800 }] }));
over(1200);
const app = await shellWithRooms({ name: "room-window", rooms: [["Garden", "garden"], ["Travel", "travel"]], env: { EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS: "1000", EXXPERTS_SCHEDULER_EXECUTION_LOOP_INTERVAL_MS: "1000", EXXPERTS_ROOM_QUIET_MS: "2000", EXXPERTS_DESKTOP_TEST_SIGHT: fileURLToPath(new URL("./test-sight.mjs", import.meta.url)), EXXPERTS_DESKTOP_TEST_NODE: process.execPath, EXXPERTS_DESKTOP_TEST_AS_MAC: "1", EXXPERTS_TEST_SCREEN: screenFile }, answer: async (messages) => {
  toldAi.push(JSON.stringify(messages));
  await new Promise((resolve) => setTimeout(resolve, thinks));
  if (/And the rot/.test(JSON.stringify(messages.slice(-2)))) return { refuse: "Not this one." };
  // A chat's first page is only asked about once the AI asks for it a second time.
  return /Look it up|Not opened yet: /.test(JSON.stringify(messages.at(-1))) ? { site: "https://roses.example.com/when" } : "Cut them in March.";
} });
try {
  const { shell, page } = app;
  // A protected room would open a page without a question. Set before the first message: a later change sends the AI the room's state anew, after the message it answers.
  const mode = "/api/persistent-agents/garden/bash-settings";
  await app.ask(mode, "PUT", { autoApprove: false, protection: await page.evaluate(async (from) => (await (await fetch(from)).json()).protection, mode) });
  const own = () => shell.windows().filter((each) => !each.isClosed() && each.url().includes("small&own"));
  /** An entry of the menus as they stand: a press on it, or what it says. */
  const entry = (label, press = false) => shell.evaluate(({ Menu }, [name, does]) => {
    const all = Menu.getApplicationMenu()?.items.flatMap((menu) => menu.submenu?.items ?? []) ?? [], found = all.find((item) => item.label.toLowerCase() === name.toLowerCase());
    if (does) found?.click();
    return found ? { enabled: found.enabled, checked: found.checked, door: !!found.icon } : null;
  }, [label, press]);
  const boxOf = (win) => win.locator(".composer-box textarea").first();
  /** The app's window with a room open, or the room's own, comes to the front, as by a click on it: what means one room is on in the first and rests in the second. */
  const toFront = (ownOne) => until("the window in front, and the menu with it", () => shell.evaluate(({ BrowserWindow, Menu }, small) => {
    const all = BrowserWindow.getAllWindows(), own = (each) => each.webContents.getURL().includes("small&own"), wanted = all.find((each) => own(each) === small);
    // A window that has just opened may come forward once more.
    if (all.some((each) => each !== wanted && each.isFocused()) || !wanted.isFocused()) { wanted.focus(); return false; }
    return Menu.getApplicationMenu().items.flatMap((menu) => menu.submenu?.items ?? []).find(({ id }) => id === "ownWindow").enabled === !small;
  }, ownOne));
  /** The room itself, not its frame while it opens. */
  const openGarden = async () => { await page.evaluate(() => { location.hash = "#/room/garden"; }); await page.locator(".workbench:not(.room-frame) .composer-box textarea").first().waitFor(); await toFront(false); };

  await step("the menus are the page's, each room with its door, and what needs a room is off without one", async () => {
    await page.evaluate(() => { location.hash = "#/rooms"; });
    await until("the page's menus", async () => (await entry("Open room in new window"))?.enabled === false);
    const labels = await shell.evaluate(({ Menu }) => Menu.getApplicationMenu().items.map(({ label }) => label));
    assert.deepEqual(labels.slice(-6), ["File", "Edit", "View", "Rooms", "Window", "Help"]);
    // The rooms come a moment after the page.
    await until("both rooms with their doors", async () => {
      const names = await shell.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find(({ label }) => label === "Rooms").submenu.items.filter(({ icon }) => icon).map(({ label }) => label.split(" · ")[0]));
      return names.sort().join() === "Garden,Travel";
    });
  });

  await step("a room opens in one window of its own, and a message written there stands in both", async () => {
    await openGarden();
    await entry("Open room in new window", true);
    const win = await until("the room's window", () => own()[0]);
    await boxOf(win).waitFor();
    await openGarden();
    await entry("Open room in new window", true);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(own().length, 1);
    // With it in front, the entry rests: it would open the room in the app's window, which isn't the one being looked at.
    await toFront(true);
    await toFront(false);
    await boxOf(win).fill("When do I cut the roses?");
    await win.keyboard.press("Enter");
    for (const each of [win, page]) {
      await each.locator(".messages").getByText("When do I cut the roses?").first().waitFor();
      await each.locator(".messages").getByText("Cut them in March.").first().waitFor();
    }
  });

  await step("made bigger or smaller, the room uses the whole window", async () => {
    await rightAtEverySize({ shell, win: own()[0], address: "small&own", open: "chat" });
  });

  await step("as on a Mac, the room's name stands in the middle and never over the buttons, also in a narrow chat", async () => {
    const [win] = own();
    await shell.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().includes("small&own")).setContentSize(1200, 600); });
    // A Mac's own buttons end about here. Closed, the panel leaves the chat the whole window; open, the chat is as wide as that leaves it.
    const measure = (widths) => win.evaluate(async (widths) => {
      const page = document.documentElement, chat = document.querySelector(".main"), title = document.querySelector(".topbar .title"), words = title.textContent;
      page.classList.add("room-window-mac");
      page.style.setProperty("--own-left", "80px");
      title.textContent = "A room with quite a long name";
      const all = [];
      for (const width of widths) {
        chat.style.cssText = `width: ${width}px; min-width: 0; max-width: ${width}px`;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const [bar, name, shown, buttons] = [".topbar", ".topbar > .left", ".topbar .title", ".topbar-actions"].map((query) => document.querySelector(query).getBoundingClientRect());
        all.push({ width, bar: bar.width, middle: Math.round(name.left + name.width / 2 - bar.left - bar.width / 2), left: name.left - bar.left, gap: buttons.left - name.right, shown: shown.width });
      }
      title.textContent = words;
      chat.style.cssText = "";
      page.style.removeProperty("--own-left");
      page.classList.remove("room-window-mac");
      return all;
    }, widths);
    const panel = (name) => win.getByRole("button", { name, exact: true });
    if (await panel("Hide panel").count()) await panel("Hide panel").click();
    const seen = await measure([1200]);
    await panel("Show panel").click();
    await panel("Hide panel").waitFor();
    // The name slides to its new middle.
    await win.evaluate(() => Promise.all(document.getAnimations().filter((each) => each.effect.getTiming().iterations !== Infinity).map((each) => each.finished.catch(() => {}))));
    seen.push(...await measure([520, 440, 360]));
    await panel("Hide panel").click();
    for (const { width, bar, middle, left, gap, shown } of seen) assert.ok(bar === width && Math.abs(middle) <= 1 && left >= 80 && gap >= 0 && shown > 60, JSON.stringify(seen));
  });

  await step("the pin and the Window menu say the same", async () => {
    const [win] = own(), pin = win.getByRole("button", { name: "Keep in front of other windows" });
    const pressed = (on) => until(`the pin ${on ? "pressed" : "not pressed"}`, async () => await pin.getAttribute("aria-pressed") === String(on));
    const front = () => shell.evaluate(({ BrowserWindow }) => { const one = BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().includes("small&own")); one.focus(); return one.isAlwaysOnTop(); });
    await front();
    await until("Keep in Front in the menu", () => entry("Keep in Front"));
    await entry("Keep in Front", true);
    await pressed(true);
    assert.equal(await front(), true);
    await pin.click();
    await pressed(false);
    assert.equal(await front(), false);
    await until("the menu's tick gone", async () => (await entry("Keep in Front"))?.checked === false);
  });

  await step("a line of the menu goes to the window that has the keys, or brings the app's window to them", async () => {
    // As the system tells a line chosen with the arrows or read out: not by the mouse, so it says that its key was pressed.
    const choose = (id) => shell.evaluate(({ Menu }, wanted) => Menu.getApplicationMenu().items.flatMap((menu) => menu.submenu?.items ?? []).find((item) => item.id === wanted).click({ triggeredByAccelerator: true }), id);
    const appHasKeys = () => shell.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow()?.webContents.getURL().includes("small&own") === false);
    const [win] = own();
    await toFront(true);
    await choose("find");
    await win.locator(".finder input").waitFor();
    assert.equal(await appHasKeys(), false);
    assert.equal(await page.locator(".finder").count(), 0);
    await win.keyboard.press("Escape");
    await win.locator(".finder").waitFor({ state: "detached" });
    await choose("page:rooms");
    await until("the app's window in front with the page", async () => await appHasKeys() && page.url().endsWith("#/rooms"));
    await openGarden();
    await choose("find");
    await page.locator(".finder input").waitFor();
    assert.equal(await win.locator(".finder").count(), 0);
    await page.keyboard.press("Escape");
  });

  await step("the way back closes the window and takes half-written words along, once", async () => {
    const [win] = own();
    await boxOf(win).fill("And the lavender");
    // The same keys that open it lead back, also while the entry that has them rests.
    await toFront(true);
    // The window goes with the press.
    await boxOf(win).press("ControlOrMeta+Shift+N").catch(() => {});
    await until("the window gone", () => own().length === 0);
    await until("the words in the app's window", async () => await boxOf(page).inputValue() === "And the lavender");
    // Sent or cleared there, they are nowhere else.
    await boxOf(page).fill("");
    await toFront(false);
    await entry("Open room in new window", true);
    const again = await until("the room's window again", () => own()[0]);
    await boxOf(again).waitFor();
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    assert.equal(await boxOf(again).inputValue(), "");
    await again.close();
  });

  await step("words come back to a room that isn't open in the app", async () => {
    await openGarden();
    await boxOf(page).fill("");
    await entry("Open room in new window", true);
    const win = await until("the room's window", () => own()[0]);
    await boxOf(win).waitFor();
    await page.evaluate(() => { location.hash = "#/room/travel"; });
    await until("the other room", async () => (await page.title()).startsWith("Travel"));
    await boxOf(win).fill("And the thyme");
    await win.getByRole("button", { name: "Back into exxperts" }).click();
    await until("the room with its words", async () => page.url().endsWith("#/room/garden") && await boxOf(page).inputValue() === "And the thyme");
  });

  await step("words begun in the app come along into the room's window, also into one that is open", async () => {
    await openGarden();
    await boxOf(page).fill("Where do the tulips go");
    await entry("Open room in new window", true);
    const win = await until("the room's window", () => own()[0]);
    await until("the words in it", async () => await boxOf(win).inputValue() === "Where do the tulips go");
    assert.equal(await boxOf(page).inputValue(), "");
    await toFront(false);
    await boxOf(page).fill("and the crocuses?");
    await entry("Open room in new window", true);
    await until("both in it", async () => await boxOf(win).inputValue() === "Where do the tulips go\n\nand the crocuses?");
    assert.equal(await boxOf(page).inputValue(), "");
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    assert.equal(await boxOf(win).inputValue(), "Where do the tulips go\n\nand the crocuses?");
    await boxOf(win).fill("");
    await win.close();
  });

  await step("a file in the box comes along too, both ways", async () => {
    await openGarden();
    await page.locator('.composer input[type="file"]').first().setInputFiles({ name: "beds.txt", mimeType: "text/plain", buffer: Buffer.from("Two beds by the wall.") });
    const fileIn = (win) => win.locator(".composer").getByText("beds.txt").count();
    await until("the file in the app's box", () => fileIn(page));
    await boxOf(page).fill("Look at this");
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await entry("Open room in new window", true);
    const win = await until("the room's window", () => own()[0]);
    await until("the file and the words in it", async () => await boxOf(win).inputValue() === "Look at this" && await fileIn(win) === 1);
    assert.equal(await fileIn(page), 0);
    await win.getByRole("button", { name: "Back into exxperts" }).click();
    await until("both back in the app", async () => await boxOf(page).inputValue() === "Look at this" && await fileIn(page) === 1);
    await boxOf(page).fill("");
  });

  await step("words begun in a room that isn't open come along, and a window closed too soon gives them back", async () => {
    await page.evaluate(() => { location.hash = "#/room/garden"; });
    await boxOf(page).fill("Before the frost");
    await page.evaluate(() => { location.hash = "#/room/travel"; });
    await until("the other room", async () => (await page.title()).startsWith("Travel"));
    await page.locator(".rooms-sidebar, .sidebar").getByText("Garden").first().click({ button: "right" });
    await page.getByRole("menuitem", { name: "New window" }).click();
    // At once, before its page can take them.
    await until("the window", () => shell.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows().find((each) => each.getMinimumSize()[0] === 360); win?.destroy(); return !!win; }));
    await until("the words in the app again", async () => page.url().endsWith("#/room/garden") && await boxOf(page).inputValue() === "Before the frost");
    await boxOf(page).fill("");
  });

  await step("a file that comes along is only ever one of that room's own, whatever name it says", async () => {
    const shelf = (room) => path.join(app.home, ".exxperts", "app", "personalized-agents", room, "files");
    for (const [room, name, words] of [["travel", "route.txt", "The hut key is under the third stone."], ["garden", "plan.txt", "Beans go by the fence."]]) {
      fs.mkdirSync(shelf(room), { recursive: true });
      fs.writeFileSync(path.join(shelf(room), name), words);
    }
    await openGarden();
    await entry("Open room in new window", true);
    const win = await until("the room's window", () => own()[0]);
    await until("its box", () => win.evaluate(() => typeof window.exxpertsBegun === "function"));
    const names = ["plan.txt", "route.txt", "../../travel/files/route.txt", "..\\..\\travel\\files\\route.txt", "wall.png", "../../travel/files/wall.png"];
    const asked = [];
    win.on("request", (request) => { if (/\/files\//.test(request.url())) asked.push(new URL(request.url()).pathname); });
    await win.evaluate((files) => window.exxpertsBegun(JSON.stringify({ text: "What do these say?", files })), names.map((name) => ({ name, bytes: 40, extension: name.slice(-4) })));
    await until("the words in the box", async () => await boxOf(win).inputValue() === "What do these say?");
    await until("the pictures asked for", () => asked.length >= 2);
    assert.ok(asked.every((at) => /^\/api\/persistent-agents\/garden\/files\/[^/]+$/.test(at)), asked.join());
    const read = await win.evaluate(async (all) => Promise.all(all.map(async (name) => (await fetch(`/api/persistent-agents/garden/files/${encodeURIComponent(name)}`)).text())), names);
    assert.equal(read[0], "Beans go by the fence.");
    assert.ok(read.slice(1).every((said) => /not found|must be a plain name/.test(said)), read.join());
    toldAi.length = 0;
    await boxOf(win).press("Enter");
    await until("the message with the AI", () => toldAi.some((said) => said.includes("What do these say?") && said.includes("plan.txt")));
    await win.locator(".messages").getByText("Cut them in March.").last().waitFor();
    assert.ok(!toldAi.some((said) => said.includes("third stone")));
    await win.close();
  });

  // What the app's window raises, and another program that has the keys.
  await page.evaluate(() => {
    window.raised = [];
    navigator.setAppBadge = async (rooms) => { window.onIcon = rooms; };
    navigator.clearAppBadge = async () => { window.onIcon = 0; };
    window.Notification = class { static permission = "granted"; constructor(title, { tag }) { window.raised.push(title); window.last = { tag, note: this }; } };
  });
  /** Playwright lets each page believe that it has the keys. */
  const honest = async (each) => (await shell.context().newCDPSession(each)).send("Emulation.setFocusEmulationEnabled", { enabled: false });
  const otherProgram = () => shell.evaluate(({ BrowserWindow }) => { (globalThis.otherProgram ??= new BrowserWindow({ width: 200, height: 200 })).focus(); });
  /** Asks in that window. The app's window reads the rooms as the person passes by it, and from then on by itself. */
  const askIn = async (win, words) => {
    await boxOf(win).fill(words);
    await win.keyboard.press("Enter");
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await page.evaluate(() => { window.raised = []; window.dispatchEvent(new Event("focus")); });
  };
  const raised = () => page.evaluate(() => window.raised);
  /** Two of the app's own reads later. */
  const settled = async (win) => { await win.locator(".messages").getByText("Cut them in March.").last().waitFor(); await new Promise((resolve) => setTimeout(resolve, 11_000)); };

  await step("an answer in the room's own window raises no notification while that is before the person, and one while it is hidden", async () => {
    thinks = 4_000;
    await honest(page);
    await openGarden();
    await entry("Open room in new window", true);
    const win = await until("the room's window", () => own()[0]);
    await boxOf(win).waitFor();
    await honest(win);
    await page.evaluate(() => { location.hash = "#/room/travel"; });
    await toFront(true);
    await askIn(win, "And the roses by the wall?");
    await settled(win);
    assert.deepEqual(await raised(), []);
    await askIn(win, "And the ones by the gate?");
    // Playwright starts the app so that no page counts as hidden.
    await win.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); document.dispatchEvent(new Event("visibilitychange")); });
    await settled(win);
    assert.deepEqual(await raised(), ["Garden finished a response"]);
    await win.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event("visibilitychange")); });
  });

  await step("a question there is told once the person has gone to another program", async () => {
    const [win] = own();
    await toFront(true);
    await askIn(win, "Look it up");
    await win.locator(".ask-panel").waitFor();
    await new Promise((resolve) => setTimeout(resolve, 6_000));
    assert.deepEqual(await raised(), []);
    await otherProgram();
    await until("the notification", async () => (await raised()).length > 0);
    await new Promise((resolve) => setTimeout(resolve, 6_000));
    assert.deepEqual(await raised(), ["Garden needs your input"]);
    await win.close();
  });

  await step("an answer in the app's own window raises one only while that is out of sight, and a press on it opens the room", async () => {
    const outOfSight = (on) => page.evaluate((hidden) => {
      if (hidden) Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      else delete document.hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    }, on);
    await openGarden();
    await askIn(page, "And the hedge?");
    await otherProgram();
    await settled(page);
    assert.deepEqual(await raised(), []);
    // Playwright's keys leave the page sure that it has them, whatever window comes in front.
    await page.evaluate(() => { document.hasFocus = () => false; });
    await askIn(page, "And the fig?");
    await settled(page);
    assert.deepEqual(await raised(), []);
    // A Mac lets the page believe that it is seen while another window lies over it and its round corners show.
    over(0);
    await askIn(page, "And the vine?");
    await settled(page);
    assert.deepEqual(await raised(), ["Garden finished a response"]);
    over(1200);
    await page.evaluate(() => { delete document.hasFocus; location.hash = "#/rooms"; });
    await openGarden();
    await askIn(page, "And the ivy?");
    await outOfSight(true);
    await settled(page);
    assert.deepEqual(await raised(), ["Garden finished a response"]);
    assert.equal(await page.evaluate(() => window.last.tag), "finished:garden");
    await outOfSight(false);
    await page.evaluate(() => { location.hash = "#/rooms"; });
    await boxOf(page).waitFor({ state: "detached" });
    await page.evaluate(() => window.last.note.onclick());
    await until("the room", async () => page.url().endsWith("#/room/garden") && await boxOf(page).isVisible());
  });

  await step("an answer that fails out of sight is told once, in the open room and in one left behind, which counts on the app's icon until it is opened", async () => {
    // Long enough for the page to see the room at work after it has left it.
    thinks = 10_000;
    const failed = async (hidden) => {
      await page.evaluate(() => { location.hash = "#/rooms"; });
      await openGarden();
      await askIn(page, "And the rot?");
      await page.evaluate((away) => {
        document.hasFocus = () => false;
        if (away) Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
        else location.hash = "#/room/travel";
      }, hidden);
      await until("the notification", async () => (await raised()).length > 0);
      await new Promise((resolve) => setTimeout(resolve, 6_000));
      assert.deepEqual(await raised(), ["Garden couldn't finish"]);
      await page.evaluate(() => { delete document.hasFocus; delete document.hidden; });
    };
    await failed(true);
    await failed(false);
    const onIcon = () => page.evaluate(() => window.onIcon);
    assert.equal(await onIcon(), 1);
    await openGarden();
    await until("no number on the icon once the room is open", async () => await onIcon() === 0);
    await page.evaluate(() => { location.hash = "#/rooms"; });
    // Left before the next step goes back into it: a press in the moment between means no room.
    await boxOf(page).waitFor({ state: "detached" });
  });

  await step("a reminder raises one notification under its own name, with its room open in another window and with the app closed to its icon, and a press on it opens its room", async () => {
    thinks = 300;
    await openGarden();
    await entry("Open room in new window", true);
    const win = await until("the room's window", () => own()[0]);
    await boxOf(win).waitFor();
    await honest(win);
    // Only on a Mac does a room's window that lies open beside another program count as seen.
    await win.evaluate(() => { const agent = `${navigator.userAgent} Macintosh`; Object.defineProperty(navigator, "userAgent", { configurable: true, get: () => agent }); });
    await page.evaluate(() => { location.hash = "#/rooms"; });
    await otherProgram();
    const comes = async (name) => {
      await page.evaluate(() => { window.raised = []; });
      await app.ask("/api/persistent-agents/garden/schedules", "POST", { name, prompt: `Remind me to ${name}`, type: "once", schedule: new Date(Date.now() + 2_000).toISOString() });
      await until("the reminder", async () => (await raised()).length > 0, 30_000);
      await new Promise((resolve) => setTimeout(resolve, 6_000));
      assert.deepEqual(await raised(), [name]);
    };
    await comes("Call the hut");
    // Its window closed, the page reads nothing by itself.
    await page.evaluate(() => { for (const [what, is] of [["hidden", true], ["visibilityState", "hidden"]]) Object.defineProperty(document, what, { configurable: true, get: () => is }); document.dispatchEvent(new Event("visibilitychange")); });
    await comes("Book the boat");
    await page.evaluate(() => { delete document.hidden; delete document.visibilityState; document.dispatchEvent(new Event("visibilitychange")); });
    await win.close();
    await page.evaluate(() => window.last.note.onclick());
    await until("its room", async () => page.url().endsWith("#/room/garden") && await boxOf(page).isVisible());
  });

  await step("a page beside the app's own gets no way to the shell's menus or windows", async () => {
    const other = await shell.evaluate(async ({ BrowserWindow }, [at, preload]) => {
      const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, preload } });
      await win.loadURL(at);
      const before = BrowserWindow.getAllWindows().length;
      const refused = await win.webContents.executeJavaScript(`window.exxpertsShell.rooms.popOut("travel"); window.exxpertsShell.menu.tell([]); Promise.allSettled([window.exxpertsShell.rooms.keepOnTop(true), window.exxpertsShell.rooms.begun()]).then((all) => all.map(({ status }) => status).join())`);
      await new Promise((resolve) => setTimeout(resolve, 300));
      const after = BrowserWindow.getAllWindows().length;
      win.destroy();
      return { refused, more: after - before };
    }, [page.url(), preload]);
    assert.deepEqual(other, { refused: "rejected,rejected", more: 0 });
    assert.ok(await entry("Open room in new window"));
  });
} finally {
  await app.end();
  fs.rmSync(scratch, { recursive: true, force: true });
}
done();
