#!/usr/bin/env node
// Smoke for what a person sees as they quit: no window stays up while the
// server stops, so none says that the connection is lost. Once with the room
// at rest and once in the middle of an answer. A server that is lost while the
// app runs is started again, and the room is back by itself; lost once more, it
// stays away, and the window says so. A room's own window keeps what is typed in
// it while the server comes back. Opened again while the app still quits, it
// comes back.
//
//   npm run smoke:quit   (in apps/desktop; the repository installed and built; on Linux without a screen under xvfb-run)
// It builds the shell first: another build of it in the same folder at the same time breaks the run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { _electron } = createRequire(path.join(pkgRoot, "..", "..", "package.json"))("playwright");
const electron = createRequire(path.join(pkgRoot, "package.json"))("electron");
const build = spawnSync(process.execPath, [path.join(pkgRoot, "scripts", "build.mjs")], { cwd: pkgRoot, stdio: "inherit" });
if (build.status !== 0) process.exit(build.status ?? 1);

const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-quit-"));
const until = async (what, read, within = 20_000) => {
  for (const by = Date.now() + within; Date.now() < by; await new Promise((resolve) => setTimeout(resolve, 50))) {
    const found = await read();
    if (found) return found;
  }
  throw new Error(`never came: ${what}`);
};

// The AI begins an answer and never ends it.
const ai = http.createServer((request, response) => {
  request.resume();
  if (!request.url.endsWith("/chat/completions")) return response.writeHead(404).end();
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.write(`data: ${JSON.stringify({ id: "made-up", object: "chat.completion.chunk", created: 1, model: "made-up", choices: [{ index: 0, delta: { role: "assistant", content: "The first tram leaves" }, finish_reason: null }] })}\n\n`);
});
await new Promise((resolve) => ai.listen(0, "127.0.0.1", resolve));
const freePort = () => new Promise((resolve) => { const probe = net.createServer().listen(0, "127.0.0.1", () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
// Windows has no lsof: there no server is taken away.
const canLose = process.platform !== "win32";
const LOST = /Reconnecting|Offline|Connection lost|Waiting for the connection/;

/** The app with a room of its own open in it. */
async function open(name) {
  const home = path.join(root, name), app = path.join(home, ".exxperts", "app"), agent = path.join(home, ".exxperts", "agent");
  for (const dir of [app, agent]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
  write(path.join(agent, "models.json"), { providers: { "made-up": { name: "Made up", baseUrl: `http://127.0.0.1:${ai.address().port}/v1`, api: "openai-completions", models: [{ id: "made-up", name: "Made up", input: ["text"], contextWindow: 128000, maxTokens: 16000 }] } } });
  write(path.join(agent, "auth.json"), { "made-up": { type: "api_key", key: "made-up" } });
  write(path.join(app, "custom-ai-profiles.json"), { version: 1, profiles: [{ id: "custom-made-up", providerId: "made-up", label: "Made up", roomModels: ["made-up"], learnModel: "made-up", reviewMemoryModel: "made-up" }] });
  write(path.join(app, "persistent-agent-ai-profile.json"), { profileId: "custom-made-up" });
  const port = await freePort();
  const shell = await _electron.launch({
    executablePath: electron, args: [...(process.platform === "linux" ? ["--no-sandbox"] : []), pkgRoot], cwd: pkgRoot,
    env: { ...process.env, EXXPERTS_DESKTOP_SCRATCH_HOME: home, EXXPERTS_LOGIN_HOME: home, HOME: home, USERPROFILE: home, APPDATA: path.join(home, "appdata"), XDG_CONFIG_HOME: path.join(home, "config"), EXXPERTS_DESKTOP_PORT: String(port), EXXPERTS_DESKTOP_UPDATE_FEED: `http://127.0.0.1:${ai.address().port}/feed` },
  });
  const child = shell.process();
  const ended = new Promise((resolve) => child.once("exit", resolve));
  shell.context().setDefaultTimeout(20_000);
  const page = await until("the app's page", () => shell.windows().find((each) => each.url().includes(`:${port}/`)));
  await until("the page's rooms", () => page.evaluate(() => !!window.exxpertsRooms).catch(() => false));
  await page.evaluate(async () => {
    const send = async (to, method, value) => { const { ok, status } = await fetch(to, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(value) }); if (!ok) throw new Error(`${to}: ${status}`); };
    await send("/api/whats-new/seen", "POST", {});
    await send("/api/persistent-agents", "POST", { displayName: "Travel", userName: "Made Up", preferredUserAddress: "Made" });
    await send("/api/persistent-agents/travel/models", "PUT", { conversation: { provider: "made-up", model: "made-up" } });
    location.hash = "#/room/travel";
  });
  await page.reload();
  const box = page.locator("textarea").first();
  await box.waitFor();
  await until("the room, connected", async () => !LOST.test(await page.locator("body").innerText()) && await box.isEnabled());
  await until("the window, shown", () => shell.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((win) => win.isVisible())));
  return { shell, page, box, port, child, sendWaits: page.locator('button[title="Waiting for the connection"]').first(), ended, end: async () => { if (child.exitCode === null) child.kill("SIGKILL"); await ended; } };
}

/** Quits, and tells what stood in each window that was in sight on the way, read in the app itself every few milliseconds. */
async function quitAndLook({ shell, ended }, name, alsoAsQuitting = "") {
  const seen = path.join(root, `${name}.log`);
  fs.writeFileSync(seen, "");
  const from = Date.now();
  await shell.evaluate(({ app, BrowserWindow }, [file, also]) => {
    const { appendFileSync } = process.getBuiltinModule("node:fs");
    const began = Date.now();
    app.once("before-quit", () => setInterval(() => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isVisible()) continue;
        appendFileSync(file, `${JSON.stringify({ at: Date.now() - began, words: "" })}\n`);
        void win.webContents.executeJavaScript("document.body.innerText").then((words) => {
          if (!win.isDestroyed() && win.isVisible()) appendFileSync(file, `${JSON.stringify({ at: Date.now() - began, words })}\n`);
        }, () => {});
      }
    }, 10));
    app.relaunch = () => appendFileSync(`${file}.again`, "again\n");
    setTimeout(() => { app.quit(); if (also) app.emit(also, {}, []); }, 0);
  }, [seen, alsoAsQuitting]);
  await Promise.race([ended, new Promise((_, reject) => setTimeout(() => reject(new Error("the app did not end")), 15_000))]);
  const looks = fs.readFileSync(seen, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  console.log(`       ended after ${Date.now() - from} ms; a window in sight until ${looks.at(-1)?.at ?? 0} ms`);
  return looks;
}

let failed = false;
const step = async (what, does) => {
  try {
    await does();
    console.log(`  ok   ${what}`);
  } catch (error) {
    failed = true;
    console.log(`  FAIL ${what}: ${error.stack}`);
  }
};
const openedAgain = (name) => fs.existsSync(path.join(root, `${name}.log.again`));
const nothingLost = (looks) => {
  assert.deepEqual([...new Set(looks.flatMap(({ words }) => words.match(LOST) ?? []))], [], "words of a lost connection in a window in sight");
  assert.equal(looks.length, 0, "a window stayed in sight");
};
/** Its server killed: the page knows at once, and Send waits. Its line for that comes only when the loss lasts. */
const loseServer = async (app) => {
  process.kill(Number(spawnSync("lsof", ["-ti", `tcp:${app.port}`, "-sTCP:LISTEN"], { encoding: "utf8" }).stdout.trim()), "SIGKILL");
  await app.sendWaits.waitFor();
};
const withApp = async (name, does) => {
  const app = await open(name);
  try { await does(app); } finally { await app.end(); }
};

await Promise.all([
  step("a room at rest: the window goes at once, with no word of a lost connection", () => withApp("rest", async (app) => {
    nothingLost(await quitAndLook(app, "rest"));
    assert.equal(openedAgain("rest"), false, "it came back unasked");
  })),
  step("a room in the middle of an answer: the same", () => withApp("answer", async (app) => {
    await app.box.fill("When does the first tram leave?");
    await app.box.press("Enter");
    await app.page.getByText("The first tram leaves").waitFor();
    nothingLost(await quitAndLook(app, "answer"));
  })),
  step("a server lost while the app runs: the room is back by itself. Then opened again while it quits: no window, and the app comes back", () => withApp("lost", async (app) => {
    if (canLose) {
      const temporary = await app.page.evaluate(async () => (await (await fetch("/api/persistent-agents", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Temporary chat", userName: "Made Up", temporary: true }) })).json()).agent.id);
      await loseServer(app);
      await app.sendWaits.waitFor({ state: "detached", timeout: 40_000 });
      const rooms = await app.page.evaluate(async () => (await (await fetch("/api/persistent-agents")).json()).map((room) => room.id));
      assert.ok(rooms.includes(temporary), "nobody closed the app: the temporary chat that was open is still there");
      await until("the room, with no word of the loss", async () => !LOST.test(await app.page.locator("body").innerText()));
    }
    nothingLost(await quitAndLook(app, "lost", "second-instance"));
    assert.equal(openedAgain("lost"), true, "it did not come back");
  })),
  // The app starts its server again once, not a second time.
  ...(canLose ? [step("a server lost for good: the window says so. A room's own window stays with its words while the server comes back, and goes then", () => withApp("gone", async (app) => {
    await app.shell.evaluate(({ Menu }) => Menu.getApplicationMenu().items.flatMap((menu) => menu.submenu?.items ?? []).find(({ label }) => label.toLowerCase() === "open room in new window").click());
    const own = await until("the room's own window", () => app.shell.windows().find((each) => each.url().includes("small&own"))), box = own.locator("textarea").first();
    await box.waitFor();
    await until("the room in it, connected", () => box.isEnabled());
    await box.fill("Half a thought");
    await loseServer(app);
    await app.sendWaits.waitFor({ state: "detached", timeout: 40_000 });
    assert.equal(own.isClosed(), false, "the room's own window is gone");
    await until("it is connected again", async () => await box.isEnabled() && await own.locator('button[title="Waiting for the connection"]').count() === 0, 40_000);
    assert.equal(await box.inputValue(), "Half a thought");
    await loseServer(app);
    await until("the room's own window, closed", () => own.isClosed());
    await app.page.locator(".connection-banner").getByText("Reconnecting…").waitFor();
  }))] : []),
]);

ai.closeAllConnections();
ai.close();
fs.rmSync(root, { recursive: true, force: true });
console.log(`quit smoke: ${failed ? "FAIL" : "PASS"}`);
process.exit(failed ? 1 : 0);
