#!/usr/bin/env node
// Pointing at another program and asking, in the packed app, with the person at the Mac for about three minutes (README.md beside this).
//   node scripts/mac-point/point.mjs pack <new folder>     after `npm run package`; opens no window and asks for nothing
//   node scripts/mac-point/point.mjs start <that folder>   with the person there: opens the app, and a page of made-up things that says what to do
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { kept, pack, writeHome } from "./packed.mjs";

const mac = process.platform === "darwin", NAME = "exxperts pointing try 2", PAGE = path.join(path.dirname(fileURLToPath(import.meta.url)), "page.html");
const ROOMS = [["Garden party", "garden-party"], ["Recipes", "recipes"], ["Travel", "travel"]];
const textOf = (content) => (typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join(""));

/** Knows only what the page shows. Of what arrives it keeps whether it was the page's, never the words: the person may point at anything. */
export async function pointAi() {
  const seen = [], done = { is: false };
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      // The page with the steps. Its last button says that the person is through.
      if (request.url === "/") return response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(fs.readFileSync(PAGE));
      if (request.url === "/done") { done.is = true; return response.end("Done"); }
      if (!request.url.endsWith("/chat/completions")) return response.writeHead(404).end();
      const { messages, tools = [] } = JSON.parse(body), last = messages.filter(({ role }) => role === "user").map(({ content }) => textOf(content)).filter((text) => !text.startsWith("# Room state")).at(-1) ?? "";
      const is = { at: Date.now(), table: /Lanterns\t240\t272/.test(last), message: /long table by three/.test(last), picture: /From the screen[^\n]*\.png/.test(last), nothingToRead: /No words to read here/.test(last), fromTheScreen: last.includes("The person pointed at it on their screen"), password: JSON.stringify(messages).includes("made-up-secret-77") };
      if (tools.length > 0) seen.push(is);
      const got = [is.table && "The lanterns are 32 over and the cake 25. The music is 20 under.", is.message && "Ada asks for the long table by three on Saturday.", is.picture && "Your picture arrived.", is.nothingToRead && "I know what you pointed at, but it had no words. A picture would help."].filter(Boolean).join(" ");
      const say = `${got || (is.fromTheScreen ? "Words from the screen arrived, not those of the page." : "Nothing from the screen came along.")}\n\nThis is a made-up answer: no AI is asked here.`;
      const line = (delta, finish_reason = null) => response.write(`data: ${JSON.stringify({ id: "made-up", object: "chat.completion.chunk", created: 1, model: "made-up", choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
      response.writeHead(200, { "content-type": "text/event-stream" });
      line({ role: "assistant", content: say });
      line({}, "stop");
      response.end("data: [DONE]\n\n");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { seen, done, address: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

export async function makeRooms(ask) {
  await ask("/api/whats-new/seen", "POST", {});
  for (const [displayName, id] of ROOMS) {
    await ask("/api/persistent-agents", "POST", { displayName, userName: "Made Up", preferredUserAddress: "Made" });
    await ask(`/api/persistent-agents/${id}/models`, "PUT", { conversation: { provider: "made-up", model: "made-up" } });
  }
}

export async function start(folder) {
  const made = JSON.parse(fs.readFileSync(path.join(folder, "packed.json"), "utf8")), stop = path.join(folder, "stop"), ai = await pointAi(), begun = Date.now();
  fs.rmSync(stop, { force: true });
  writeHome(made.home, ai.address, ["text", "image"]);
  // Copies left open by an earlier try, in the folder beside this one: each would put its own door in the menu bar.
  const running = (pattern) => spawnSync("/usr/bin/pgrep", ["-f", pattern], { encoding: "utf8" }).stdout.trim().split("\n").filter(Boolean).map(Number);
  const earlier = running(`${path.dirname(folder).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/.*\\.app/Contents/MacOS/`);
  for (const pid of earlier) try { process.kill(pid); } catch { /* It ended by itself. */ }
  console.log(`BEFORE: ${earlier.length > 0 ? "a copy of an earlier try was still open and is closed now" : "no copy of an earlier try was open"}; other exxperts apps open: ${running("[Ee]xxperts[^/]*\\.app/Contents/MacOS/").filter((pid) => !earlier.includes(pid)).length}`);
  // The steps begin at the door on the screen, so that nobody has to tell one door in the menu bar from another.
  const windowData = path.join(made.home, "window-data");
  fs.mkdirSync(windowData, { recursive: true });
  fs.writeFileSync(path.join(windowData, "desk-door.json"), JSON.stringify({ on: true }));
  const own = Object.entries(kept(made, ai)).flatMap(([name, value]) => ["--env", `${name}=${value}`]), { NODE_OPTIONS: _none, ...env } = process.env;
  const child = spawn("/usr/bin/open", ["-n", "-W", ...own, made.app], { stdio: "ignore", env }), over = new Promise((resolve) => child.on("exit", resolve));
  setTimeout(() => spawnSync("/usr/bin/open", [`${ai.address}/`]), 6000);
  console.log("OPEN: the page in the browser says every step to the person");
  let told = 0;
  const looks = setInterval(() => {
    for (; told < ai.seen.length; told += 1) console.log(`ARRIVED: ${JSON.stringify({ ...ai.seen[told], at: Math.round((ai.seen[told].at - begun) / 1000) })}`);
    if (ai.done.is || fs.existsSync(stop)) spawnSync("/usr/bin/pkill", ["-f", made.program]);
  }, 300);
  await over;
  clearInterval(looks);
  ai.close();
  const any = (what) => ai.seen.some((each) => each[what]), result = { questions: ai.seen.length, table: any("table"), message: any("message"), picture: any("picture"), nothingToRead: any("nothingToRead"), password: any("password") };
  fs.writeFileSync(path.join(folder, "found.json"), `${JSON.stringify(result, null, 1)}\n`);
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , what, where] = process.argv, folder = where && path.resolve(where);
  try {
    if (!mac) throw new Error("This try is for a Mac. Elsewhere: npm run smoke:point-at-screen");
    if (what === "pack" && folder) { const { app } = await pack(folder, { name: NAME, id: "pointing-try-2", startAi: pointAi, makeRooms }); console.log(`PACKED: ${app}\nIts rooms are made. Nothing was opened.`); }
    else if (what === "start" && folder) { const found = await start(folder); console.log(JSON.stringify(found, null, 1)); process.exit(found.table && found.picture && !found.password ? 0 : 1); }
    else throw new Error("point.mjs pack <new folder>, then point.mjs start <that folder>");
  } catch (error) { console.error(error.message); process.exit(1); }
}
