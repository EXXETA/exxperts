// The built desktop app for a check: its own server, a scratch home, made-up
// rooms and a scripted AI. On Linux without a screen under xvfb-run.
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

export const until = async (what, read, most = 20_000) => {
  for (const by = Date.now() + most; Date.now() < by; await new Promise((resolve) => setTimeout(resolve, 100))) {
    const found = await read();
    if (found) return found;
  }
  throw new Error(`never came: ${what}`);
};

export const textOf = (content) => (typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join(""));

/**
 * `answer`: what the AI says to a request's messages, awaited, the site it wants to open as `{ site }`, or its refusal as `{ refuse }`. `feed`: the body
 * of the feed for updates, or null for none. `rooms`: their names, each with
 * its id. `blind`: ids of the rooms whose AI sees no pictures. `args`: for Electron. `kept`: files that stand in the window's data already, by name.
 */
export async function shellWithRooms({ name, rooms, blind = rooms.map(([, id]) => id), answer, feed = () => null, env = {}, args = [], kept = {} }) {
  const build = spawnSync(process.execPath, [path.join(pkgRoot, "scripts", "build.mjs")], { cwd: pkgRoot, stdio: "inherit" });
  if (build.status !== 0) process.exit(build.status ?? 1);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `exxperts-${name}-`));
  const home = path.join(root, "home"), app = path.join(home, ".exxperts", "app"), agent = path.join(home, ".exxperts", "agent");
  for (const dir of [app, agent]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  const ai = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", async () => {
      const update = request.url === "/feed" ? feed() : null;
      if (update) return response.end(JSON.stringify(update));
      if (!request.url.endsWith("/chat/completions")) return response.writeHead(404).end();
      const say = await answer(JSON.parse(body).messages);
      if (say.refuse) return response.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: say.refuse } }));
      const line = (delta, finish_reason = null) => response.write(`data: ${JSON.stringify({ id: "made-up", object: "chat.completion.chunk", created: 1, model: "made-up", choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
      response.writeHead(200, { "content-type": "text/event-stream" });
      if (say.site) line({ role: "assistant", tool_calls: [{ index: 0, id: "made-up-call", type: "function", function: { name: "fetch_url", arguments: JSON.stringify({ url: say.site }) } }] });
      else line({ role: "assistant", content: say });
      line({}, say.site ? "tool_calls" : "stop");
      response.end("data: [DONE]\n\n");
    });
  });
  await new Promise((resolve) => ai.listen(0, "127.0.0.1", resolve));
  const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
  const model = (id, input) => ({ id, name: id === "made-up" ? "Made up" : "Made up, with eyes", input, contextWindow: 128000, maxTokens: 16000 });
  write(path.join(agent, "models.json"), { providers: { "made-up": { name: "Made up", baseUrl: `http://127.0.0.1:${ai.address().port}/v1`, api: "openai-completions", models: [model("made-up", ["text"]), model("made-up-eyes", ["text", "image"])] } } });
  write(path.join(agent, "auth.json"), { "made-up": { type: "api_key", key: "made-up" } });
  write(path.join(app, "custom-ai-profiles.json"), { version: 1, profiles: [{ id: "custom-made-up", providerId: "made-up", label: "Made up", roomModels: ["made-up", "made-up-eyes"], learnModel: "made-up", reviewMemoryModel: "made-up" }] });
  write(path.join(app, "persistent-agent-ai-profile.json"), { profileId: "custom-made-up" });
  fs.mkdirSync(path.join(home, "window-data"), { recursive: true });
  for (const [name, value] of Object.entries(kept)) write(path.join(home, "window-data", name), value);
  const port = await new Promise((resolve) => { const probe = net.createServer().listen(0, "127.0.0.1", () => { const { port: free } = probe.address(); probe.close(() => resolve(free)); }); });

  const shell = await _electron.launch({
    executablePath: electron, args: [...(process.platform === "linux" ? ["--no-sandbox"] : []), ...args, pkgRoot], cwd: pkgRoot,
    env: { ...process.env, EXXPERTS_DESKTOP_SCRATCH_HOME: home, EXXPERTS_LOGIN_HOME: home, HOME: home, USERPROFILE: home, APPDATA: path.join(root, "appdata"), XDG_CONFIG_HOME: path.join(root, "config"), EXXPERTS_DESKTOP_PORT: String(port), EXXPERTS_DESKTOP_UPDATE_FEED: `http://127.0.0.1:${ai.address().port}/feed`, ...env },
  });
  const end = async () => {
    const child = shell.process();
    const ended = child.exitCode === null ? new Promise((resolve) => child.once("exit", resolve)) : Promise.resolve();
    await shell.evaluate(({ app: running }) => running.quit()).catch(() => {});
    await Promise.race([ended, new Promise((resolve) => setTimeout(resolve, 10_000))]);
    if (child.exitCode === null) child.kill("SIGKILL");
    ai.closeAllConnections();
    ai.close();
    fs.rmSync(root, { recursive: true, force: true });
  };
  try {
    // The menu as it was last made.
    await shell.evaluate(({ Menu }) => {
      const real = Menu.buildFromTemplate.bind(Menu);
      Menu.buildFromTemplate = (items) => {
        if (items.some(({ label }) => label === "Quit exxperts")) globalThis.lastMenu = items;
        return real(items);
      };
    });
    shell.context().setDefaultTimeout(15_000);
    const page = await until("the app's page", () => shell.windows().find((each) => each.url().includes(`:${port}/`)));
    await until("the page's rooms for the menu", () => page.evaluate(() => !!window.exxpertsRooms).catch(() => false));
    const ask = async (address, method, value) => {
      const got = await page.evaluate(async ([to, how, body]) => { const { status, ok } = await fetch(to, { method: how, headers: { "content-type": "application/json" }, body }); return { status, ok }; }, [address, method, JSON.stringify(value)]);
      assert.ok(got.ok, `${method} ${address}: ${got.status}`);
    };
    await ask("/api/whats-new/seen", "POST", {});
    for (const [displayName, id] of rooms) {
      await ask("/api/persistent-agents", "POST", { displayName, userName: "Made Up", preferredUserAddress: "Made" });
      await ask(`/api/persistent-agents/${id}/models`, "PUT", { conversation: { provider: "made-up", model: blind.includes(id) ? "made-up" : "made-up-eyes" } });
    }
    await page.reload();
    await until("the page again", () => page.evaluate(() => !!window.exxpertsRooms).catch(() => false));
    return {
      shell, page, port, home, end, ask,
      // Closing the window reads the rooms anew.
      closeWindow: () => shell.evaluate(({ BrowserWindow }, at) => BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().includes(at) && !win.webContents.getURL().includes("small"))?.close(), `:${port}/`),
      menu: () => shell.evaluate(() => (globalThis.lastMenu ?? []).map(({ label, type, sublabel, icon }) => ({ label: label ?? type, sublabel, door: icon ? icon.getSize().width : 0 }))),
      // A row may come only with the rooms, a moment after the start.
      press: (label) => until(`"${label}" in the menu`, () => shell.evaluate((_, name) => { const row = globalThis.lastMenu?.find((item) => item.label === name); row?.click(); return !!row; }, label)),
    };
  } catch (error) {
    await end();
    throw error;
  }
}

/** Runs the steps of a check, each to its end, and says how it went. */
export function steps(name) {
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
  return { step, done: () => { console.log(`${name}: ${failed ? "FAIL" : "PASS"}`); process.exit(failed ? 1 : 0); } };
}
