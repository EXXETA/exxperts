#!/usr/bin/env node
// Smoke for asking about something on the screen, in the built app with its own
// server, made-up rooms and a scripted AI: nothing is looked at before the
// press, a lit table goes as its words, a chart as its picture, password fields
// and windows lying over it are in neither, an AI that sees no pictures gets the
// words read on this computer, a program that keeps passwords doesn't light up,
// a frame where that can't be told takes no picture, a question that waited
// goes to the room it was turned to,
// what was picked can be left out, a file that doesn't arrive keeps the
// question, and without a sight the frame is drawn on a picture of the screen.
// What the system says about the screen comes from test-sight.mjs; the picture
// is the real one of the screen, of windows this check opens there.
//
//   npm run smoke:point-at-screen   (in apps/desktop; the repository installed and built; on Linux without a screen under
//   xvfb-run -a -s "-screen 0 1280x900x24")
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { shellWithRooms, steps, textOf, until } from "./shell-with-rooms.mjs";
import { rightAtEverySize } from "./window-sizes.mjs";

if (process.platform === "darwin") {
  console.log("point at screen smoke: NOT HERE: on a Mac the permissions are for a person to give");
  process.exit(0);
}
const only = process.env.ONLY;
const { step: every, done } = steps("point at screen smoke");
const step = (name, does) => (!only || new RegExp(only).test(name) ? every(name, () => { fs.writeFileSync(screenFile, JSON.stringify(screenNow)); return does(); }) : undefined);
const POINT = "From My Screen…";
const at = (x, y, width, height) => ({ x, y, width, height });
const words = (said, x, y, width = 90) => ({ words: said, ...at(x, y, width, 18) });

// The screen: a table and a chart in "Tables", a password field on the chart, "Mail" over its right side, a vault below.
const SECRET = "made-up-secret-77", BEHIND = "Behind the mail";
const table = at(60, 60, 400, 90), chart = at(60, 180, 400, 160), field = at(80, 300, 120, 24), mail = at(380, 170, 200, 100), vault = at(60, 420, 300, 120);
const COLOURS = { chart: [0, 160, 80], field: [220, 0, 0], mail: [0, 0, 220], vault: [220, 200, 0] };
const screenNow = {
  windows: [
    { id: 2, app: "Mail", title: "A private subject", ...mail, pieces: [words("Private words of a mail nobody pointed at", 390, 180, 180)] },
    { id: 1, app: "Tables", title: "Budget", ...at(40, 40, 560, 340), parts: [{ ...at(70, 66, 380, 28), name: "Lanterns" }, { ...at(70, 96, 380, 28), name: "Cake" }, { ...table, name: "Budget table", table: true }, { ...chart, name: "Spent per week, chart" }], pieces: [
      words("Lanterns", 80, 70), words("240", 300, 70, 40), words("272", 380, 70, 40), words("Cake", 80, 100), words("310", 300, 100, 40), words("335", 380, 100, 40),
      words("Spent per week", 80, 190), words(BEHIND, 390, 200), { ...words(SECRET, field.x, field.y), ...field, secret: true },
    ] },
    { id: 3, app: "Bitwarden", title: "Vault", ...vault, parts: [], pieces: [words("Another secret of the vault", 80, 440, 200)] },
  ],
  words: [{ words: "Spent per week, week one 40, week two 90", ...at(0.1, 0.1, 0.6, 0.1) }],
};
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-screen-"));
const screenFile = path.join(scratch, "screen.json"), askedFile = path.join(scratch, "asked.jsonl");
fs.writeFileSync(screenFile, JSON.stringify(screenNow));
const questions = () => (fs.existsSync(askedFile) ? fs.readFileSync(askedFile, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);

const sent = [];
const start = (env) => shellWithRooms({
  name: "point", rooms: [["Garden", "garden"], ["Recipes", "recipes"]], blind: ["recipes"], env,
  args: ["--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  answer: async (messages) => { sent.push(messages); return `Answer ${sent.length}.`; },
});
/** The words of the last request. */
const lastSent = () => sent.at(-1).filter(({ role }) => role === "user").map(({ content }) => textOf(content)).join("\n");
/** The pictures in the rooms' Files, as addresses: a room's AI opens one from there. */
const picturesIn = (home) => fs.readdirSync(home, { recursive: true }).filter((each) => /From [^/\\]*\.png$/.test(each)).map((each) => `data:image/png;base64,${fs.readFileSync(path.join(home, each)).toString("base64")}`);
/** The made-up windows as plain colours on the real screen. */
const paint = (shell) => shell.evaluate(async ({ BrowserWindow }, [boxes]) => {
  const back = new BrowserWindow({ x: 0, y: 0, width: 700, height: 600, frame: false, show: false, skipTaskbar: true, title: "Colours" });
  globalThis.back = back;
  const html = `<title>Colours</title><body style="margin:0;background:#fff">${boxes.map(([{ x, y, width, height }, [r, g, b]]) => `<div style="position:absolute;left:${x}px;top:${y}px;width:${width}px;height:${height}px;background:rgb(${r},${g},${b})"></div>`).join("")}`;
  await back.loadURL(`data:text/html,${encodeURIComponent(html)}`);
  back.setBounds({ x: 0, y: 0, width: 700, height: 600 });
  back.showInactive();
}, [[[chart, COLOURS.chart], [field, COLOURS.field], [mail, COLOURS.mail], [vault, COLOURS.vault]]]);
/** How many pixels of a picture have each colour, and its size. */
const coloursIn = (shell, picture) => shell.evaluate(({ nativeImage }, [address, colours]) => {
  const image = nativeImage.createFromDataURL(address), pixels = image.toBitmap(), size = image.getSize();
  const near = (i, [r, g, b]) => Math.abs(pixels[i + 2] - r) + Math.abs(pixels[i + 1] - g) + Math.abs(pixels[i] - b) < 30;
  const counts = Object.fromEntries(Object.keys(colours).map((name) => [name, 0]));
  for (let i = 0; i < pixels.length; i += 4) for (const [name, colour] of Object.entries(colours)) if (near(i, colour)) counts[name] += 1;
  return { ...counts, ...size };
}, [picture, { ...COLOURS, grey: [0x9a, 0x9a, 0x9a] }]);

/** Under xvfb nothing makes a window clear, so the page over the screen would be in the picture: the made-up windows are taken by themselves. The last step takes the real screen. */
const withoutCover = (shell) => shell.evaluate(({ desktopCapturer, nativeImage, screen }) => {
  desktopCapturer.getSources = async () => {
    const { width, height } = screen.getPrimaryDisplay().size, seen = (await globalThis.back.webContents.capturePage()).resize({ width: 700, height: 600 }).toBitmap(), whole = Buffer.alloc(width * height * 4, 0xff);
    for (let y = 0; y < 600; y += 1) seen.copy(whole, y * width * 4, y * 700 * 4, (y + 1) * 700 * 4);
    return [{ display_id: String(screen.getPrimaryDisplay().id), thumbnail: nativeImage.createFromBitmap(whole, { width, height }) }];
  };
});

const over = (shell) => until("the page over the screen", async () => {
  for (const win of shell.windows()) if (win.url().startsWith("data:") && await win.title().catch(() => "") === "Point at something" && await win.locator("#says").count().then((count) => count > 0).catch(() => false)) return win;
  return null;
});
/** The page that keeps the frame while the question is written. */
const keptPage = async (shell) => { for (const win of shell.windows()) if (win.url().startsWith("data:") && await win.title().catch(() => "") === "Point at something") return win; return null; };
const small = (shell) => until("the small window", () => shell.windows().find((each) => each.url().endsWith("/ask.html")));
const overs = (shell) => shell.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((win) => win.getTitle() === "Point at something").length);
/** The answer to the question that was just asked. */
let askedBefore = 0;
const answered = (win) => win.getByText(`Answer ${askedBefore + 1}.`, { exact: true }).waitFor();
const askIn = async (win, question) => {
  if (question) await win.locator(".ask-words").fill(question);
  askedBefore = sent.length;
  await win.locator(".ask-words").press("Enter");
};
/** In the bar the rooms come with a press on the door; beside a card they stand there. */
const choose = async (win, name) => {
  await win.locator(".ask-words").waitFor();
  if (await win.locator(".is-bar").count() > 0 && await win.locator(".ask-rooms").count() === 0) await win.locator(".ask-door").click();
  await win.getByRole("option", { name: new RegExp(`^${name}`) }).click();
};
const bar = (win) => win.locator(".ask-page.is-bar").waitFor({ timeout: 10_000 });
const boundsOf = (shell, ending) => shell.evaluate(({ BrowserWindow }, end) => { const win = BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().includes(end)); return win && { ...win.getBounds(), visible: win.isVisible() }; }, ending);
/** A message of the app's own (ask-here.ts): whole on its screen, over the rest, and pressed. */
const answerMessage = async (shell, words, button) => {
  const win = await until(`the message: ${words}`, async () => { for (const each of shell.windows()) if (!each.isClosed() && each.url().startsWith("data:") && await each.title().catch(() => "") === words) return each; return null; });
  await until("it in sight", () => shell.evaluate(({ BrowserWindow }, title) => BrowserWindow.getAllWindows().find((each) => each.getTitle() === title)?.isVisible(), words));
  const { box, area, top } = await shell.evaluate(({ BrowserWindow, screen }, title) => { const one = BrowserWindow.getAllWindows().find((each) => each.getTitle() === title), box = one.getBounds(); return { box, area: screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea, top: one.isAlwaysOnTop() }; }, words);
  assert.ok(top && Math.abs(box.x + box.width / 2 - area.x - area.width / 2) <= 1 && box.y >= area.y && box.y + box.height <= area.y + area.height, JSON.stringify({ box, area, top }));
  assert.ok(await win.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth), "all its words fit");
  if (process.env.PICTURES) await win.screenshot({ path: path.join(process.env.PICTURES, `${words.replace(/\W+/g, "-")}.png`) });
  if (button === "Escape") await win.keyboard.press("Escape").catch(() => {});
  else await win.getByRole("button", { name: button, exact: true }).click().catch(() => {});
  await until("the message gone", () => win.isClosed());
};
const middle = ({ x, y, width, height }) => [x + width / 2, y + height / 2];
const press = async (page, [x, y]) => {
  await page.mouse.move(x - 3, y);
  await page.mouse.move(x, y);
  await page.locator("#lit.is-on").waitFor({ timeout: 5000 });
  await page.mouse.down();
  await page.mouse.up().catch(() => {});
};
const drag = async (page, { x, y, width, height }) => {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.move(x + width, y + height);
  await page.mouse.up().catch(() => {});
};

const app = await start({ EXXPERTS_DESKTOP_TEST_SIGHT: path.join(path.dirname(fileURLToPath(import.meta.url)), "test-sight.mjs"), EXXPERTS_TEST_SCREEN: screenFile, EXXPERTS_TEST_ASKED: askedFile });
const { shell } = app;
try {
  await app.closeWindow();
  await paint(shell);
  if (process.platform === "linux") await withoutCover(shell);
  const pick = async (does) => {
    await app.press(POINT);
    await does(await over(shell));
    // The window of the question before may still be there, hidden.
    await until("the question in sight", async () => (await boundsOf(shell, "/ask.html"))?.visible);
    return small(shell);
  };
  const again = async () => { const open = shell.windows().find((each) => each.url().includes("small#/room")); if (open) { await open.getByRole("button", { name: "Close", exact: true }).click(); await until("the chat gone", () => open.isClosed()); } };

  await step("nothing on the screen is looked at before the press", async () => {
    await app.press("Ask a Room…");
    const win = await small(shell);
    await win.locator(".ask-room.is-chosen").waitFor();
    await win.keyboard.press("Escape");
    assert.deepEqual(questions(), []);
  });

  await step("a table that lit up goes as its words, in rows and columns, and nothing else does", async () => {
    const win = await pick((page) => press(page, [300, 80]));
    await bar(win);
    const frame = await keptPage(shell);
    assert.deepEqual(await frame.locator("#tag").evaluate((tag) => [tag.children[1].textContent, tag.children[2].textContent]), ["Tables", "Budget table"], "what goes keeps its frame and its name");
    assert.equal(await win.locator(".ask-picked").count(), 0);
    // The system's own pointer is back: the room's doesn't stand beside it, whatever the page still hears.
    assert.equal(await frame.evaluate(async () => { dispatchEvent(new PointerEvent("pointermove", { clientX: 200, clientY: 100 })); await new Promise(requestAnimationFrame); return getComputedStyle(document.querySelector("#pointer")).opacity; }), "0");
    const { x, y } = await boundsOf(shell, "/ask.html");
    assert.ok(Math.abs(x - table.x) < 3 && Math.abs(y - (table.y + table.height + 8)) < 3, `right under the table: ${x}, ${y}`);
    await choose(win, "Garden");
    await askIn(win, "Which one is over?");
    await answered(win);
    const said = lastSent();
    assert.match(said, /Lanterns\t240\t272\nCake\t310\t335/);
    assert.match(said, /Which one is over\?/);
    assert.match(said, /The person pointed at it on their screen: these are not their own words[^\n]*only what was in sight there[^\n]*only of that part\.\nBudget table\n\nLanterns/);
    const chat = await boundsOf(shell, "small#/room");
    assert.deepEqual([chat.width, chat.height], [420, 480]);
    assert.ok(Math.abs(chat.x - x) < 3 && Math.abs(chat.y - y) < 3, `the chat stands where the question was: ${chat.x}, ${chat.y}`);
    assert.equal(picturesIn(app.home).length, 0);
    assert.deepEqual([SECRET, BEHIND, "nobody pointed at", "A private subject", "Spent per week", "secret of the vault"].filter((each) => JSON.stringify(sent).includes(each)), []);
    assert.equal(await overs(shell), 0, "the outline is gone once the question is on its way");
    // Its file, opened in the app: the table as one, and no word for the AI.
    const file = fs.readdirSync(app.home, { recursive: true }).find((each) => /From the screen, Budget\.txt$/.test(each));
    assert.equal(fs.readFileSync(path.join(app.home, file), "utf8"), "Budget table\n\nLanterns\t240\t272\nCake\t310\t335");
    await again();
  });

  await step("made bigger or smaller, the chat, its models and an open file use the whole window, and Esc closes the file before the window", async () => {
    const win = await pick((page) => press(page, [300, 80]));
    await bar(win);
    await choose(win, "Garden");
    await askIn(win, "Which one is over?");
    await answered(win);
    const sized = (open) => rightAtEverySize({ shell, win, address: "small#/room", open });
    await sized("chat");
    await win.locator(".model-pick-trigger").click();
    await sized("models");
    await win.keyboard.press("Escape");
    await until("the menu gone", async () => await win.locator(".model-pick-panel").count() === 0);
    await win.locator(".messages").getByText("From the screen, Budget", { exact: false }).first().click();
    await win.locator(".artifact-viewer").waitFor();
    await sized("file");
    await win.keyboard.press("Escape");
    await until("the file gone", async () => await win.locator(".artifact-viewer").count() === 0);
    await win.locator(".composer-box").first().waitFor();
    // The window goes with the press.
    await win.keyboard.press("Escape").catch(() => {});
    await until("the window gone", () => win.isClosed());
  });

  await step("a page its browser doesn't describe yet lights nothing up, and a press waits for it and takes the part", async () => {
    const [mailWindow, tables, vaultWindow] = screenNow.windows;
    fs.writeFileSync(screenFile, JSON.stringify({ ...screenNow, windows: [mailWindow, { ...tables, soon: true }, vaultWindow] }));
    const win = await pick(async (page) => {
      await page.mouse.move(297, 80);
      await page.mouse.move(300, 80);
      await until("the word that it comes", async () => await page.locator("#says").textContent() === "Reading the page…");
      await page.mouse.down();
      await page.mouse.up();
      // Moved on meanwhile, it is still the place of the press that counts.
      await page.mouse.move(300, 260);
      const before = questions().length;
      await until("it looks again by itself", () => questions().length > before + 2);
      assert.equal(await page.locator("#lit.is-on").count(), 0);
      assert.ok(!(await boundsOf(shell, "/ask.html"))?.visible, "nothing is taken yet");
      fs.writeFileSync(screenFile, JSON.stringify(screenNow));
    });
    await bar(win);
    const { all } = await win.evaluate(() => window.exxpertsShell.ask.picked());
    assert.deepEqual(all.map(({ name, words }) => [name, words.includes("Lanterns\t240")]), [["Budget table", true]]);
    await win.keyboard.press("Escape").catch(() => {});
  });

  await step("words that waited in the room's box stand on one line again once a question has gone before them", async () => {
    const asked = async (question) => { const win = await pick((page) => press(page, [300, 80])); await bar(win); await choose(win, "Garden"); await askIn(win, question); await answered(win); return win; };
    const first = await asked("Which one is over?");
    await first.locator(".composer-box textarea").first().fill("and the music");
    // The room keeps them after a moment.
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await first.keyboard.press("Escape").catch(() => {});
    await until("the window gone", () => first.isClosed());
    const win = await asked("And by how much?"), box = win.locator(".composer-box").first();
    await until("the words that waited", async () => await box.locator("textarea").first().inputValue() === "and the music");
    assert.ok(!/is-tall/.test(await box.getAttribute("class")), "on one line");
    await again();
  });

  await step("inside a table the arrow takes one row, and up again all of it", async () => {
    await app.press(POINT);
    const page = await over(shell), high = () => page.locator("#lit").evaluate((lit) => Math.round(parseFloat(lit.style.height)));
    await page.mouse.move(297, 80);
    await page.mouse.move(300, 80);
    await page.locator("#lit.is-on").waitFor();
    assert.equal(await high(), table.height);
    assert.match(await page.locator("#says").innerText(), /All of the table/);
    await page.keyboard.press("ArrowDown");
    await until("one row", async () => await high() === 28);
    await page.locator("#says.is-said").waitFor({ state: "attached", timeout: 1500 });
    await page.mouse.move(300, 110);
    await until("the next row", async () => await page.locator("#tag span").innerText() === "Cake");
    await page.keyboard.press("ArrowUp");
    await until("the table", async () => await high() === table.height);
    await page.keyboard.press("Escape").catch(() => {});
    await until("the page gone", async () => await overs(shell) === 0);
  });

  await step("wherever it is, the question stands whole on the screen and not over what it asks about, and one out of reach comes back with its words", async () => {
    const area = await shell.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea);
    const isWhole = ({ x, y, width, height }) => x >= area.x && y >= area.y && x + width <= area.x + area.width && y + height <= area.y + area.height;
    const low = at(area.x + 700, area.y + area.height - 300, 400, 296);
    fs.writeFileSync(screenFile, JSON.stringify({ windows: [{ id: 9, app: "Notes", title: "", ...at(low.x - 20, low.y - 200, 500, 500), parts: [{ ...low, name: "At the foot" }], pieces: [words("Six words stand here to read", low.x + 10, low.y + 10, 200)] }] }));
    const win = await pick((page) => press(page, [low.x + 200, low.y + 280]));
    await bar(win);
    await win.locator(".ask-door").click();
    await win.locator(".ask-rooms").waitFor();
    await until("room for the list", async () => (await boundsOf(shell, "/ask.html")).height > 100);
    const open = await boundsOf(shell, "/ask.html");
    assert.ok(isWhole(open) && open.y + open.height <= low.y, `whole and above it: ${JSON.stringify(open)}`);
    // Its free ground moves it, the edge at the top too, and what is pressed or written in doesn't.
    const grip = await win.evaluate(() => {
      const region = (part) => { for (let each = part; each; each = each.parentElement) { const is = getComputedStyle(each).webkitAppRegion; if (is === "drag" || is === "no-drag") return is; } return "none"; };
      return { top: region(document.elementFromPoint(innerWidth / 2, 3)), held: [...document.querySelectorAll(".ask-page :is(button, textarea, [role=option])")].filter((part) => region(part) !== "no-drag").map((part) => part.className) };
    });
    assert.deepEqual(grip, { top: "drag", held: [] });
    await win.locator(".ask-door").click();
    await win.locator(".ask-words").fill("Words that must stay");
    const lose = () => shell.evaluate(({ BrowserWindow }) => { const lost = BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().endsWith("/ask.html")); lost.emit("will-move"); lost.setBounds({ ...lost.getBounds(), x: 3000, y: 2000 }); });
    await lose();
    // A display went or changed: it comes by itself.
    await shell.evaluate(({ screen }) => { screen.emit("display-metrics-changed", {}, screen.getPrimaryDisplay(), ["workArea"]); });
    await until("it back by itself", async () => isWhole(await boundsOf(shell, "/ask.html")));
    await lose();
    await win.keyboard.press("Escape");
    await until("it closed", async () => !(await boundsOf(shell, "/ask.html")).visible);
    await app.press("Ask a Room…");
    await until("it in sight", async () => { const at = await boundsOf(shell, "/ask.html"); return at.visible && isWhole(at); });
    assert.equal(await win.locator(".ask-words").inputValue(), "Words that must stay");
    // The door does the same: pressed, and Esc.
    await lose();
    await app.press(POINT);
    await (await over(shell)).keyboard.press("Escape").catch(() => {});
    await until("it in sight again", async () => { const at = await boundsOf(shell, "/ask.html"); return at.visible && isWhole(at); });
    assert.equal(await win.locator(".ask-words").inputValue(), "Words that must stay");
    await win.locator(".ask-words").fill("");
    await win.getByRole("button", { name: "Leave it out" }).click();
    await win.keyboard.press("Escape");
  });

  await step("a chart goes as its picture, with the password field and the window over it painted over", async () => {
    const win = await pick((page) => press(page, [100, 250]));
    await choose(win, "Garden");
    await askIn(win, "What does it show?");
    await answered(win);
    assert.match(lastSent(), /From the screen, Budget\.png/);
    const pictures = picturesIn(app.home);
    assert.equal(pictures.length, 1);
    const { width, height, ...seen } = await coloursIn(shell, pictures[0]), fine = width / chart.width;
    assert.ok(Math.abs(height / chart.height - fine) < 0.05, `${width} x ${height}`);
    assert.ok(seen.chart > 30_000, JSON.stringify(seen));
    assert.deepEqual([seen.field, seen.mail, seen.vault], [0, 0, 0]);
    assert.ok(seen.grey > 5_000, JSON.stringify(seen));
    assert.ok(!JSON.stringify(sent).includes(SECRET));
    await again();
  });

  await step("an AI that sees no pictures gets the words in it, read on this computer", async () => {
    const win = await pick((page) => press(page, [100, 250]));
    await choose(win, "Recipes");
    await askIn(win, "And in words?");
    await answered(win);
    assert.match(lastSent(), /week one 40, week two 90/);
    assert.equal(picturesIn(app.home).length, 1, "only the chart from before");
    await again();
  });

  await step("a frame through windows has what stands in it, without the password, and with the key held several go together", async () => {
    await app.press(POINT);
    const page = await over(shell);
    await page.keyboard.down("Control");
    await drag(page, at(70, 250, 400, 80));
    await page.locator(".lit.is-on:not(#lit)").waitFor({ timeout: 10_000 });
    await page.mouse.move(300, 81);
    await page.locator("#lit.is-on:not(.is-drawn)").waitFor();
    await page.mouse.down();
    await page.mouse.up();
    await until("two frames", async () => await page.locator(".lit.is-on:not(#lit)").count() === 2);
    await page.keyboard.up("Control").catch(() => {});
    const win = await small(shell);
    await bar(win);
    await choose(win, "Garden");
    const { all } = await win.evaluate(() => window.exxpertsShell.ask.picked());
    assert.deepEqual(all.map(({ words }) => words.includes("Lanterns")), [false, true]);
    const { width, height, ...seen } = await coloursIn(shell, all[0].picture);
    assert.ok(Math.abs(width / height - 5) < 0.1, `${width} x ${height}`);
    assert.ok(seen.chart > 1000 && seen.mail > 500, JSON.stringify(seen));
    assert.equal(seen.field, 0);
    // Held in the bar, the key goes on pointing; let go of, the words are still there.
    await win.locator(".ask-words").fill("Both of them");
    await win.keyboard.down("Control");
    const page2 = await over(shell);
    await until("both frames again", async () => await page2.locator(".lit.is-on:not(#lit)").count() === 2);
    await page2.keyboard.up("Control").catch(() => {});
    await until("the bar again", async () => (await boundsOf(shell, "/ask.html"))?.visible);
    assert.equal(await win.locator(".ask-words").inputValue(), "Both of them");
    await askIn(win);
    await answered(win);
    assert.match(lastSent(), /Lanterns\t240/);
    assert.match(lastSent(), /From the screen[^\n]*\.png/);
    await again();
  });

  await step("Tab asks the next room, in the pointer and in the bar, each in its own colour", async () => {
    const colour = (page) => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--colour").trim());
    await app.press(POINT);
    const page = await over(shell), first = await colour(page);
    await page.waitForFunction(() => document.querySelector("#beside img").src.startsWith("data:image/png"));
    await page.keyboard.press("Tab");
    await page.waitForFunction((before) => getComputedStyle(document.documentElement).getPropertyValue("--colour").trim() !== before, first);
    const second = await colour(page);
    await press(page, [300, 80]);
    const win = await small(shell);
    await bar(win);
    const name = () => win.locator(".ask-words").getAttribute("aria-label"), before = await name();
    const kept = await keptPage(shell);
    assert.equal(await colour(kept), second);
    await win.locator(".ask-words").press("Tab");
    await until("the other room", async () => await name() !== before);
    await until("its colour around the frame", async () => await colour(kept) === first);
    await win.keyboard.press("Escape");
    await until("the frame gone", async () => await overs(shell) === 0);
  });

  await step("a question left alone comes back with a card that says what goes, and that can be left out", async () => {
    const win = await pick((page) => press(page, [300, 80]));
    await bar(win);
    await win.locator(".ask-words").fill("Only this question");
    await win.keyboard.press("Escape");
    await app.press("Ask a Room…");
    await win.locator(".ask-picked-columns").waitFor();
    assert.equal(await win.locator(".ask-picked-from").innerText(), "From Tables");
    await win.getByRole("button", { name: "Leave it out" }).click();
    assert.equal(await win.locator(".ask-picked").count(), 0);
    await choose(win, "Garden");
    await askIn(win);
    await answered(win);
    assert.ok(!lastSent().split("Only this question").at(-1).includes("Lanterns"));
    await again();
  });

  await step("a question that waited goes to the room it was turned to, with the picture that was added", async () => {
    await app.press(POINT);
    await press(await over(shell), [300, 80]);
    const win = await small(shell);
    await until("the question in sight", async () => (await boundsOf(shell, "/ask.html"))?.visible);
    await bar(win);
    const name = () => win.locator(".ask-words").getAttribute("aria-label"), before = await name();
    await win.locator(".ask-words").press("Tab");
    await until("the other room", async () => await name() !== before);
    const turnedTo = await name();
    await win.locator(".ask-words").evaluate(async (box) => {
      const canvas = new OffscreenCanvas(40, 20);
      canvas.getContext("2d").fillRect(0, 0, 40, 20);
      const data = new DataTransfer();
      data.items.add(new File([await canvas.convertToBlob()], "image.png", { type: "image/png" }));
      box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await win.locator(".ask-theirs").waitFor();
    await win.locator(".ask-words").fill("Between us");
    await win.keyboard.press("Escape");
    await until("it out of sight", async () => !(await boundsOf(shell, "/ask.html")).visible);
    await app.press("Ask a Room…");
    await win.locator(".ask-picked").first().waitFor();
    assert.equal(await name(), turnedTo, "still the room it was turned to");
    assert.equal(await win.locator(".ask-words").inputValue(), "Between us");
    assert.equal(await win.locator(".ask-picked").count(), 2, "what was pointed at, and the picture");
    // What is left out stays out, too.
    await win.getByRole("button", { name: "Leave it out" }).last().click();
    await win.keyboard.press("Escape");
    await app.press("Ask a Room…");
    await win.locator(".ask-picked").first().waitFor();
    assert.deepEqual([await name(), await win.locator(".ask-picked").count()], [turnedTo, 1]);
    await win.getByRole("button", { name: "Leave it out" }).click();
    await win.locator(".ask-words").fill("");
    await win.keyboard.press("Escape");
  });

  const deskDoor = () => until("the door", async () => { for (const win of shell.windows()) if (win.url().startsWith("data:") && await win.title().catch(() => "") === "Door on the screen") return win; return null; });
  /** Whether the person sees the room's own door, the plain one, or nothing of either. */
  const seen = (door) => door.evaluate(() => { const [img, svg] = ["img", "svg"].map((each) => { const it = document.querySelector(each); return it && getComputedStyle(it).visibility === "visible" && it; }); return img && !svg && img.naturalWidth > 0 ? "its own" : svg && !img ? "the plain one" : "neither"; });
  /** Whether the big window's page can draw doors. */
  const drawing = (works) => app.page.evaluate((can) => { const ways = window.exxpertsRooms, real = (globalThis.realWays ??= { ...ways }); ways.face = can ? real.face : async (...from) => ({ ...await real.face(...from), door: "", solid: "", news: "" }); ways.rows = can ? real.rows : (doors) => real.rows(doors); }, works);

  await step("a door with letters on it is there too when only the small window has drawn it", async () => {
    await app.ask("/api/persistent-agents/garden/look", "POST", { look: { colour: "#4a63d8", sign: { is: "letters" } } });
    await drawing(false);
    await shell.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().endsWith("/ask.html"))?.destroy(); });
    await until("the old one gone", () => !shell.windows().some((each) => each.url().endsWith("/ask.html")));
    await app.press("Ask a Room…");
    const win = await small(shell);
    await choose(win, "Garden");
    await win.keyboard.press("Escape");
    await app.press("Keep a Door on the Screen");
    const door = await deskDoor();
    await until("Garden's own door", async () => await seen(door) === "its own" && await door.locator("button").getAttribute("title") === "Ask Garden about your screen");
    await app.press("Keep a Door on the Screen");
    await drawing(true);
  });

  await step("a door on the screen starts the pointing, stays where it is put, and Esc brings it back", async () => {
    await app.press("Keep a Door on the Screen");
    const door = await deskDoor();
    await until("its picture", async () => await seen(door) === "its own");
    const isThere = () => shell.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((each) => each.getTitle() === "Door on the screen")?.isVisible() ?? false);
    await until("it in sight", isThere);
    await door.locator("button").click();
    const page = await over(shell);
    assert.equal(await isThere(), false, "while the person points, the pointer is the door");
    await page.keyboard.press("Escape").catch(() => {});
    await until("the door again", isThere);
    // Its own menu, as the person sees it: the system's, so what it holds is asked for here.
    const items = async () => {
      await shell.evaluate(({ Menu }) => { globalThis.popped = null; Menu.prototype.popup = function () { globalThis.popped = this; }; });
      await door.locator("button").click({ button: "right" });
      return until("its menu", () => shell.evaluate(() => globalThis.popped?.items.map(({ label, type, checked }) => (type === "separator" ? "-" : `${checked ? "✓ " : ""}${label}`))));
    };
    const choose = (label) => shell.evaluate((_, name) => { globalThis.popped.items.find((each) => each.label === name).click(); }, label);
    const first = await items(), [mine, other] = first.some((each) => each.startsWith("✓ Garden")) ? ["Garden", "Recipes"] : ["Recipes", "Garden"];
    assert.deepEqual(first, ["From My Screen…", `Call ${mine}`, "-", ...first.slice(3, 5), "-", "Settings…", "Open exxperts", "-", "Take Off the Screen"]);
    assert.deepEqual(first.slice(3, 5).sort(), [other, `✓ ${mine}`].sort());
    const picture = () => door.locator("img").getAttribute("src"), before = await picture();
    // The page can't draw it: a plain door stands there, never the sign of a broken picture.
    await drawing(false);
    await choose(other);
    await until("the plain door", async () => await seen(door) === "the plain one");
    if (process.env.PICTURES) await door.screenshot({ path: path.join(process.env.PICTURES, "plain-door.png"), omitBackground: true });
    await drawing(true);
    await choose(other);
    await until("the other room's door", async () => await seen(door) === "its own" && await picture() !== before);
    assert.ok((await items()).includes(`✓ ${other}`));
    // It stays where it is put, and clear of the lower corner at first.
    const where = () => shell.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((each) => each.getTitle() === "Door on the screen").getBounds());
    const { workArea } = await shell.evaluate(({ screen }) => screen.getPrimaryDisplay()), stood = await where();
    assert.ok(stood.y + stood.height < workArea.y + workArea.height / 2, JSON.stringify(stood));
    await choose("Take Off the Screen");
    await until("no door", async () => !(await isThere()));
    await app.press("Keep a Door on the Screen");
    await until("the door once more", isThere);
    assert.deepEqual(await where(), stood);
    await app.press("Keep a Door on the Screen");
    await until("no door", async () => !(await isThere()));
  });

  await step("a program that keeps passwords doesn't light up, a frame has it painted over, and Esc stops", async () => {
    await app.press(POINT);
    const page = await over(shell), before = questions().length;
    await page.mouse.move(...middle(vault));
    await until("the look at the vault", () => questions().length > before);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(await page.locator("#lit.is-on").count(), 0);
    await page.keyboard.press("Escape").catch(() => {});
    await until("the page gone", async () => await overs(shell) === 0);
    const win = await pick((cover) => drag(cover, at(50, 410, 200, 100)));
    await choose(win, "Garden");
    const seen = await coloursIn(shell, (await win.evaluate(() => window.exxpertsShell.ask.picked())).all[0].picture);
    assert.equal(seen.vault, 0);
    assert.ok(seen.grey > 5000);
    assert.ok(!(await win.locator("body").innerText()).includes("vault"));
    await win.keyboard.press("Escape");
    await app.press("Ask a Room…");
    await win.getByRole("button", { name: "Leave it out" }).click();
    await win.locator(".ask-words").fill("Half a question");
    await win.getByRole("button", { name: "Point at something on the screen" }).click();
    await (await over(shell)).keyboard.press("Escape").catch(() => {});
    await until("the small window again", () => shell.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((each) => each.webContents.getURL().endsWith("/ask.html") && each.isVisible())));
    assert.equal(await win.locator(".ask-words").inputValue(), "Half a question");
    await win.locator(".ask-words").fill("");
    await win.keyboard.press("Escape");
  });

  await step("a frame is called after a window only where it is seen there, and never after one that keeps passwords", async () => {
    const side = (id, title, x) => ({ id, app: "Notes", title, ...at(x, 40, 280, 340), pieces: [] }), hidden = { id: 23, app: "Mail", title: "Hidden subject", ...at(40, 40, 560, 340), pieces: [] };
    const drawn = async (windows, area) => {
      fs.writeFileSync(screenFile, JSON.stringify({ ...screenNow, windows }));
      const win = await pick((page) => drag(page, area));
      await bar(win);
      const { all: [{ app: from, title }] } = await win.evaluate(() => window.exxpertsShell.ask.picked());
      await win.keyboard.press("Escape").catch(() => {});
      return [from, title];
    };
    assert.deepEqual(await drawn([side(21, "Plan A", 40), side(22, "Plan B", 320), hidden], at(50, 50, 540, 320)), ["", ""], "two windows, and one behind both");
    assert.deepEqual(await drawn([{ ...hidden, app: "KeePassXC", title: "private-passwords.kdbx - KeePassXC" }], at(50, 50, 500, 300)), ["", ""], "a program that keeps passwords");
    assert.deepEqual(await drawn([side(21, "Plan A", 40), hidden], at(50, 50, 260, 300)), ["Notes", "Plan A"], "one window in all of the frame");
    fs.writeFileSync(screenFile, JSON.stringify(screenNow));
  });

  await step("a frame where no answer comes about the windows in it takes no picture, and says why", async () => {
    fs.writeFileSync(screenFile, JSON.stringify({ ...screenNow, silent: true }));
    await app.press(POINT);
    await drag(await over(shell), at(50, 410, 200, 100));
    const said = await until("the message", async () => { for (const each of shell.windows()) if (!each.isClosed() && await each.title().catch(() => "") === "That couldn't be picked.") return each; return null; });
    await said.getByText("couldn't check whether a password program is open there, so it took no picture").waitFor();
    await answerMessage(shell, "That couldn't be picked.", "OK");
    assert.equal(await overs(shell), 0);
    assert.ok(!(await boundsOf(shell, "/ask.html"))?.visible, "nothing to ask about");
  });

  await step("no answer about what lies over a lit window: nothing is picked, and it says so", async () => {
    await app.press(POINT);
    const page = await over(shell);
    await page.mouse.move(300, 81);
    await page.locator("#lit.is-on").waitFor();
    fs.writeFileSync(screenFile, JSON.stringify({ ...screenNow, windows: [] }));
    await page.mouse.down();
    await page.mouse.up().catch(() => {});
    await answerMessage(shell, "That couldn't be picked.", "OK");
  });

  await step("made smaller or larger with the app, the bar stands close around its line, and grows with the words", async () => {
    // One zoom for all pages of the app's own address, as after a press of its keys in the big window.
    const zoom = (level) => shell.evaluate(({ BrowserWindow }, [to, address]) => BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().includes(address) && !each.webContents.getURL().includes("/ask.html")).webContents.setZoomLevel(to), [level, `:${app.port}/`]);
    const seen = async (name) => { if (process.env.PICTURES) fs.writeFileSync(path.join(process.env.PICTURES, `${name}.png`), Buffer.from(await shell.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().endsWith("/ask.html")).webContents.capturePage()).toPNG().toString("base64")), "base64")); };
    for (const level of [-2, 1.5]) {
      await zoom(level);
      const win = await pick((page) => press(page, [300, 80]));
      await bar(win);
      const words = win.locator(".ask-words"), high = async () => (await boundsOf(shell, "/ask.html")).height;
      const fits = async () => { const [page, height] = [await win.evaluate(() => document.querySelector(".ask-page").offsetHeight), await high()]; return Math.abs(height - page * 1.2 ** level) < 1.5; };
      await until(`the window as high as its page at ${level}`, fits);
      await seen(`bar-at-${level}`);
      const line = await high();
      assert.ok(Math.abs(line - 50 * 1.2 ** level) < 1.5, `${line} at ${level}`);
      await words.fill("One line\nand a second\nand a third");
      await until("room for three lines", async () => await fits() && await high() > line * 1.7);
      await seen(`bar-grown-at-${level}`);
      await words.fill("");
      await until("one line again", async () => await high() === line);
      await win.keyboard.press("Escape");
    }
    await zoom(0);
  });

  await step("a file that doesn't arrive keeps the question, and the second try goes", async () => {
    const win = await pick((page) => press(page, [300, 80])), before = sent.length;
    await choose(win, "Garden");
    let broken = true;
    await win.route("**/api/persistent-agents/*/files*", (route) => (broken && route.request().method() === "POST" ? route.abort() : route.continue()));
    await askIn(win, "Does it arrive?");
    await win.getByRole("alert").waitFor();
    assert.equal(await win.locator(".ask-words").inputValue(), "Does it arrive?");
    assert.equal(await overs(shell), 1, "its frame stays too");
    assert.equal(sent.length, before);
    broken = false;
    await win.locator(".ask-words").press("Enter");
    await until("the answer", () => sent.length > before);
    assert.match(lastSent(), /Does it arrive\?/);
    await again();
  });

  // The two voice models are stood in for: what the microphone heard is said here, and every spoken sentence is a short silence.
  const ears = new Set();
  let heard = "";
  const context = shell.context();
  await context.routeWebSocket(/\/ws\/voice/, (ws) => {
    ears.add(ws);
    ws.onMessage((message) => { if (typeof message === "string" && JSON.parse(message).type === "finish") ws.send(JSON.stringify({ type: "final", text: heard })); });
    ws.onClose(() => { ears.delete(ws); });
    ws.send(JSON.stringify({ type: "ready" }));
  });
  await context.route("**/api/voice/settings", async (route) => {
    const response = await route.fetch(), payload = await response.json();
    await route.fulfill({ response, json: { ...payload, engine: { available: true, message: null }, models: payload.models.map((model) => ({ ...model, installed: true, download: { phase: "ready", receivedBytes: model.bytes, totalBytes: model.bytes, unpackedBytes: 0, message: null, running: false } })) } });
  });
  const silence = Buffer.alloc(44 + 1600);
  silence.write("RIFF", 0); silence.writeUInt32LE(36 + 1600, 4); silence.write("WAVEfmt ", 8); silence.writeUInt32LE(16, 16); silence.writeUInt16LE(1, 20); silence.writeUInt16LE(1, 22);
  silence.writeUInt32LE(16000, 24); silence.writeUInt32LE(32000, 28); silence.writeUInt16LE(2, 32); silence.writeUInt16LE(16, 34); silence.write("data", 36); silence.writeUInt32LE(1600, 40);
  await context.route("**/api/voice/tts", (route) => route.fulfill({ contentType: "audio/wav", body: silence }));

  await step("the question can be spoken, and stands there to be read before it goes", async () => {
    const win = await pick((page) => press(page, [300, 80]));
    await bar(win);
    await choose(win, "Garden");
    heard = "Which one is over by voice?";
    await win.getByRole("button", { name: "Dictate", exact: true }).click();
    await until("the microphone open", async () => await win.getByRole("group", { name: "Dictation" }).getByText("Listening").count() > 0);
    await win.getByRole("button", { name: "Done", exact: true }).click();
    await until("the spoken words", async () => /by voice\?/.test(await win.locator(".ask-words").inputValue()));
    await askIn(win);
    await answered(win);
    assert.match(lastSent(), /Lanterns\t240/);
    assert.match(lastSent(), /over by voice\?/);
    await again();
  });

  await step("a call begins from the question, and what was pointed at goes with the first words said", async () => {
    const win = await pick((page) => press(page, [300, 80])), before = sent.length;
    await bar(win);
    await choose(win, "Garden");
    await win.getByRole("button", { name: "Call Garden about this" }).click();
    await until("the call listening", () => ears.size > 0);
    await win.locator(".voice-panel").waitFor();
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(sent.length, before, "nothing goes before a word is said");
    for (const event of [{ type: "speech" }, { type: "partial", text: "What is over here?" }, { type: "turn", text: "What is over here?" }]) for (const ws of ears) ws.send(JSON.stringify(event));
    await until("the first words", () => sent.length > before);
    assert.match(lastSent(), /Lanterns\t240/);
    assert.match(lastSent(), /What is over here\?/);
    await win.close();
  });

  await step("the door's own menu calls its room, and nothing from the screen goes along", async () => {
    const before = sent.length;
    ears.clear();
    await app.press("Keep a Door on the Screen");
    const door = await deskDoor();
    await shell.evaluate(({ Menu }) => { globalThis.popped = null; Menu.prototype.popup = function () { globalThis.popped = this; }; });
    await door.locator("button").click({ button: "right" });
    await until("its menu", () => shell.evaluate(() => !!globalThis.popped));
    // One window beside the door, as large as the chat from the start, and no list of rooms on the way.
    await shell.evaluate(({ app: running }) => {
      globalThis.sizes = [];
      running.once("browser-window-created", (_, win) => { for (const each of ["show", "resize"]) win.on(each, () => { if (win.isVisible()) globalThis.sizes.push(win.getBounds()); }); });
    });
    await shell.context().addInitScript(() => { new MutationObserver(() => { if (document.querySelector(".ask-line, .ask-rooms")) sessionStorage.setItem("saw-the-question", "1"); }).observe(document, { childList: true, subtree: true }); });
    await shell.evaluate(() => { globalThis.popped.items.find(({ label }) => label.startsWith("Call ")).click(); });
    await until("the call listening", () => ears.size > 0);
    const chat = await until("the small chat", () => shell.windows().find((each) => each.url().includes("small#/room")));
    assert.equal(await chat.evaluate(() => sessionStorage.getItem("saw-the-question")), null);
    const sizes = await shell.evaluate(() => globalThis.sizes), its = await shell.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((each) => each.getTitle() === "Door on the screen").getBounds());
    assert.ok(sizes.length > 0 && sizes.every(({ x, y, width, height }) => width === 420 && height === 480 && x === sizes[0].x && y === sizes[0].y), JSON.stringify(sizes));
    const [{ x: left, y: top }] = sizes;
    assert.ok(Math.min(Math.abs(left + 420 - its.x), Math.abs(left - its.x - its.width), Math.abs(top - its.y - its.height), Math.abs(top + 480 - its.y)) < 60, `beside the door: ${JSON.stringify([sizes[0], its])}`);
    await chat.locator(".voice-panel").waitFor();
    assert.equal(sent.length, before);
    await chat.close();
    await app.press("Keep a Door on the Screen");
  });

  await step("a page beside the app's own can't see what was picked, nor start the pointing", async () => {
    const win = await pick((page) => press(page, [300, 80]));
    await bar(win);
    const [beside] = await Promise.all([shell.waitForEvent("window"), app.page.evaluate(() => { window.open("/ask.html"); })]);
    await beside.waitForLoadState();
    const got = await beside.evaluate(() => window.exxpertsShell?.ask.picked().then((is) => is, () => null) ?? null);
    assert.equal(got, null);
    await beside.evaluate(() => window.exxpertsShell?.ask.point());
    assert.equal(await beside.evaluate(() => window.exxpertsShell?.rooms.point("garden").then(() => "heard", () => "refused") ?? "refused"), "refused");
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(await shell.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((each) => each.getTitle() === "Point at something" && each.isFocusable()).length), 0);
    await beside.close();
  });

  await step("from the + of a chat the window steps aside, and what is picked stands in the box of that chat", async () => {
    const { page } = app, own = () => boundsOf(shell, `:${app.port}/#/room/garden`);
    await page.evaluate(() => { location.hash = "#/room/garden"; });
    await app.press("Open exxperts");
    await until("the app's window", async () => (await own())?.visible);
    const begin = async () => {
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await page.getByRole("menuitem", { name: "From my screen" }).click();
      const frame = await over(shell);
      assert.equal((await own()).visible, false, "it stands in nobody's way");
      return frame;
    };
    const box = page.locator("textarea").first();
    await box.fill("Which one is over?");
    await (await begin()).keyboard.press("Escape").catch(() => {});
    await until("the window back after Esc", async () => (await own()).visible);
    assert.equal(await page.getByText("From the screen, Budget", { exact: false }).locator("visible=true").and(page.locator(".composer-box *")).count(), 0);
    await press(await begin(), [300, 80]);
    await until("the window back with it", async () => (await own()).visible);
    await page.locator(".composer-box").getByText("From the screen, Budget", { exact: false }).first().waitFor();
    assert.equal(await box.inputValue(), "Which one is over?");
    assert.equal(await overs(shell), 0, "no frame stays");
    askedBefore = sent.length;
    if (process.env.PICTURES) await page.screenshot({ path: path.join(process.env.PICTURES, "from-the-plus.png") });
    await box.press("Enter");
    await answered(page);
    assert.match(lastSent(), /The person pointed at it on their screen[^\n]*\nBudget table\n\nLanterns/);
  });
} finally {
  await app.end();
}

// As on a Mac, played: only its own helper may read, after the person's yes, and nobody takes pictures.
const mac = await start({ EXXPERTS_DESKTOP_TEST_SIGHT: path.join(path.dirname(fileURLToPath(import.meta.url)), "test-sight.mjs"), EXXPERTS_DESKTOP_TEST_AS_MAC: "1", EXXPERTS_TEST_SCREEN: screenFile, EXXPERTS_TEST_ASKED: askedFile });
try {
  await mac.shell.evaluate(({ desktopCapturer }) => {
    globalThis.pictures = 0;
    desktopCapturer.getSources = async () => { globalThis.pictures += 1; return []; };
  });
  await mac.closeWindow();
  const pickThere = async (does) => {
    await does(await over(mac.shell));
    await until("the question in sight", async () => (await boundsOf(mac.shell, "/ask.html"))?.visible);
    const win = await small(mac.shell);
    await bar(win);
    return win;
  };

  await step("on a Mac the first press asks for the person's yes, and once it is there the pointing begins", async () => {
    fs.writeFileSync(screenFile, JSON.stringify({ ...screenNow, allowed: false }));
    fs.rmSync(askedFile, { force: true });
    await mac.press(POINT);
    await answerMessage(mac.shell, "Let exxperts read what you point at", "Escape");
    assert.equal(await overs(mac.shell), 0);
    assert.deepEqual(questions().map(({ what }) => what), ["allowed"], "after Not Now the system isn't asked, and nothing is read");
    await mac.press(POINT);
    await answerMessage(mac.shell, "Let exxperts read what you point at", "Not Now");
    await mac.press(POINT);
    await answerMessage(mac.shell, "Let exxperts read what you point at", "Continue");
    await until("the system's question", () => questions().some(({ what }) => what === "ask"));
    fs.writeFileSync(screenFile, JSON.stringify(screenNow));
    await answerMessage(mac.shell, "exxperts can read what you point at now", "Point now");
    const win = await pickThere((page) => press(page, [300, 80]));
    assert.deepEqual((await win.evaluate(() => window.exxpertsShell.ask.picked())).all.map(({ words, picture }) => [words.includes("Lanterns\t240"), picture]), [[true, null]]);
    assert.equal(await win.locator(".ask-note").count(), 0);
    await win.keyboard.press("Escape");
  });

  await step("on a Mac a chart says how to add a picture of it, and the person's own goes along", async () => {
    await mac.press(POINT);
    const win = await pickThere((page) => press(page, [100, 250]));
    await choose(win, "Recipes");
    await win.getByText("Recipes’s AI can’t see pictures. Tab asks another room.").waitFor();
    await choose(win, "Garden");
    await win.getByText("paste it here").waitFor();
    const { y } = await boundsOf(mac.shell, "/ask.html"), kept = await keptPage(mac.shell);
    assert.ok(y >= chart.y + chart.height, `the question leaves the chart free: ${y}`);
    assert.equal(await kept.locator("#lit").evaluate((lit) => getComputedStyle(lit).backgroundColor), "rgba(0, 0, 0, 0)");
    const paste = () => win.locator(".ask-words").evaluate(async (box) => {
      const canvas = new OffscreenCanvas(40, 20);
      canvas.getContext("2d").fillRect(0, 0, 40, 20);
      const data = new DataTransfer();
      data.items.add(new File([await canvas.convertToBlob()], "image.png", { type: "image/png" }));
      box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    // What lay in the clipboard before the press is something else, and stays out.
    await paste();
    await win.getByText("copied before you pointed, so it stayed out").waitFor();
    assert.deepEqual((await win.evaluate(() => window.exxpertsShell.ask.picked())).all.map(({ picture }) => picture), [null]);
    assert.equal(await win.locator(".ask-theirs").count(), 0);
    fs.writeFileSync(screenFile, JSON.stringify({ ...screenNow, copied: 2 }));
    await paste();
    await win.getByText("Your picture goes with the question.").waitFor();
    const { x: left, y: top, width: wide, height: high } = await boundsOf(mac.shell, "/ask.html");
    assert.ok(top >= chart.y + chart.height || top + high <= chart.y || left >= chart.x + chart.width || left + wide <= chart.x, "still beside the chart");
    assert.equal(await win.locator(".is-bar").count(), 1);
    await askIn(win, "What does it show?");
    await answered(win);
    assert.match(lastSent(), /From the screen, Budget\.png/);
    assert.equal(await mac.shell.evaluate(() => globalThis.pictures), 0, "the app itself took none");
  });

  await step("on a Mac a part without words, pointed at from the + of a chat, is said at once and adds no file", async () => {
    const { page, shell: there } = mac;
    fs.writeFileSync(screenFile, JSON.stringify({ ...screenNow, windows: [{ id: 5, app: "Paint", title: "Drawing", ...at(40, 40, 560, 340), parts: [{ ...chart }], pieces: [] }] }));
    await page.evaluate(() => { location.hash = "#/room/garden"; });
    await mac.press("Open exxperts");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("menuitem", { name: "From my screen" }).click();
    await press(await over(there), [100, 250]);
    await page.getByText("No words came from there. Show it as a picture").waitFor();
    if (process.env.PICTURES) await page.screenshot({ path: path.join(process.env.PICTURES, "no-words-from-the-plus.png") });
    assert.equal(await page.locator(".composer-box").getByText("From the screen", { exact: false }).count(), 0);
    fs.writeFileSync(screenFile, JSON.stringify(screenNow));
    await mac.closeWindow();
  });

  await step("on a Mac a chart without a picture says to the room what was meant", async () => {
    const open = mac.shell.windows().find((each) => each.url().includes("small#/room"));
    await open?.getByRole("button", { name: "Close", exact: true }).click();
    fs.writeFileSync(screenFile, JSON.stringify({ ...screenNow, windows: screenNow.windows.slice(1).map((each) => ({ ...each, pieces: [] })) }));
    await mac.press(POINT);
    const win = await pickThere((page) => press(page, [100, 250]));
    await choose(win, "Garden");
    await askIn(win, "And this?");
    await answered(win);
    assert.match(lastSent(), /Spent per week, chart\n\nNo words to read here, and no picture/);
  });
} finally {
  await mac.end();
}

if (process.platform === "linux") {
  const plain = await start({});
  try {
    await step("without a sight the frame is drawn on a picture of the screen", async () => {
      await plain.closeWindow();
      await paint(plain.shell);
      // The real screen is taken here: the window must have been drawn on it.
      await until("the colours on the screen", () => plain.shell.evaluate(async ({ desktopCapturer, screen }, [left, top, [r, g, b]]) => {
        const { size } = screen.getPrimaryDisplay(), [source] = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: size });
        const pixels = source.thumbnail.toBitmap(), at = (top * source.thumbnail.getSize().width + left) * 4;
        return Math.abs(pixels[at + 2] - r) + Math.abs(pixels[at + 1] - g) + Math.abs(pixels[at] - b) < 30;
      }, [200, 240, COLOURS.chart]));
      await plain.press(POINT);
      const page = await over(plain.shell);
      await page.waitForFunction(() => document.getElementById("still").naturalWidth > 0);
      await drag(page, at(100, 210, 200, 60));
      const win = await small(plain.shell);
      const seen = await coloursIn(plain.shell, await win.locator(".ask-picked-picture").getAttribute("src"));
      assert.ok(seen.chart > seen.width * seen.height * 0.9, JSON.stringify(seen));
    });
  } finally {
    await plain.end();
  }
}
fs.rmSync(scratch, { recursive: true, force: true });
done();
