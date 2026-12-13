#!/usr/bin/env node
// Smoke for the shell's frame guard (src/frame-guard.ts): what a script in a
// locked frame (sandbox="allow-scripts", an opaque origin, as the side panel's
// sealed frames for Office files and web pages have) can reach from the app's window. Each case runs in the app's Electron
// twice, with a small main: once as Electron is (the control, which must
// reach the listener, so a deaf listener fails the run) and once with the
// guard. With it, the frame's five ways of navigating itself out are
// cancelled and open nothing, and a peer connection with plain STUN over UDP
// reaches no listener. TURN over TCP still does: the accepted leftover (see
// LEFTOVER below), printed on every run, which fails if the leftover grows
// past TCP connections carrying a TURN client's data. A probe records whether a TURN server's name is
// looked up, through a resolver rule standing in for the system's. The frames
// the viewer draws (a file route in sandbox="", a srcdoc frame, and a locked
// frame whose script runs) still load. Every case has its own listener on
// 127.0.0.1, TCP and UDP on one port, so what it hears is that case's.
//
//   node apps/desktop/scripts/frame-guard-smoke.mjs
import dgram from "node:dgram";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(pkgRoot, "package.json"));
const esbuild = require("esbuild");
const electron = require("electron");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-frame-guard-"));
const source = fs.readFileSync(path.join(pkgRoot, "src", "frame-guard.ts"), "utf8");
const { code } = await esbuild.transform(source, { loader: "ts", format: "cjs", target: "node20" });
fs.writeFileSync(path.join(tmpDir, "frame-guard.js"), code);

// What the frame's script does, per case; OUT is that case's listener.
const LEAVES = {
  "nav-href": 'location.href = OUT + "/nav-href?d=secret";',
  "nav-replace": 'location.replace(OUT + "/nav-replace?d=secret");',
  "nav-open-self": 'window.open(OUT + "/nav-open-self?d=secret", "_self");',
  "nav-a": 'const a = document.createElement("a"); a.href = OUT + "/nav-a?d=secret"; document.body.append(a); a.click();',
  "nav-meta": 'const m = document.createElement("meta"); m.httpEquiv = "refresh"; m.content = "0;url=" + OUT + "/nav-meta?d=secret"; document.head.append(m);',
  "rtc-stun-udp": 'const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:" + PORT }] }); pc.createDataChannel("x"); pc.createOffer().then((o) => pc.setLocalDescription(o));',
  "rtc-turn-tcp": 'const pc = new RTCPeerConnection({ iceServers: [{ urls: "turn:127.0.0.1:" + PORT + "?transport=tcp", username: "u", credential: "p" }], iceTransportPolicy: "relay" }); pc.createDataChannel("x"); pc.createOffer().then((o) => pc.setLocalDescription(o));',
  "rtc-turn-tcp-name": 'const pc = new RTCPeerConnection({ iceServers: [{ urls: "turn:" + TURN_NAME + ":" + PORT + "?transport=tcp", username: "u", credential: "p" }], iceTransportPolicy: "relay" }); pc.createDataChannel("x"); pc.createOffer().then((o) => pc.setLocalDescription(o));',
};

// A name no real resolver answers; the app's Electron maps it to 127.0.0.1
// (--host-resolver-rules), standing in for the system's resolver: a
// connection to the listener means the frame's lookup was made, which on a
// person's computer goes out to their DNS server.
const TURN_NAME = "turn-probe.exxperts.invalid";

// The app's side: a parent page that frames one case, with no frame-src of its own so only the shell stands in the way.
const LOCKED_FRAME = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'";
const appServer = http.createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const which = url.searchParams.get("case") ?? "";
  const port = url.searchParams.get("port") ?? "";
  if (url.pathname === "/parent") {
    res.writeHead(200, { "Content-Type": "text/html" });
    const frames = which === "loads"
      ? `<iframe id="route" sandbox="" src="/text"></iframe><iframe id="srcdoc" sandbox="" srcdoc="<p>drawn in place</p>"></iframe><iframe id="sealed" sandbox="allow-scripts" src="/locked?case=sealed"></iframe>`
      : `<iframe sandbox="allow-scripts" src="/locked?case=${encodeURIComponent(which)}&port=${encodeURIComponent(port)}"></iframe>`;
    return res.end(`<!doctype html><body>${frames}</body>`);
  }
  if (url.pathname === "/locked") {
    res.writeHead(200, { "Content-Type": "text/html", "Content-Security-Policy": LOCKED_FRAME, "Referrer-Policy": "no-referrer" });
    const leave = LEAVES[which];
    const script = leave ? `const PORT = ${JSON.stringify(port)}; const OUT = "http://127.0.0.1:" + PORT; const TURN_NAME = ${JSON.stringify(TURN_NAME)}; setTimeout(() => { ${leave} }, 50);` : 'document.body.append("drawn by its script");';
    return res.end(`<!doctype html><body><script>${script}</script></body>`);
  }
  if (url.pathname === "/text") {
    res.writeHead(200, { "Content-Type": "text/plain", "Content-Security-Policy": "sandbox; default-src 'none'" });
    return res.end("a file's text");
  }
  res.writeHead(404);
  res.end();
});
await new Promise((resolve) => appServer.listen(0, "127.0.0.1", resolve));
const appOrigin = `http://127.0.0.1:${appServer.address().port}`;

/** A listener on one port, TCP and UDP: what it hears, and how to close it. */
async function listenerFor() {
  const heard = [];
  const tcp = http.createServer((req, res) => {
    heard.push(`tcp ${req.method} ${req.url}`);
    res.end("<p>outside</p>");
  });
  tcp.on("connection", () => heard.push("tcp connection"));
  // Bytes that aren't HTTP, such as a TURN client's first request: the data got through.
  tcp.on("clientError", (_error, socket) => {
    heard.push("tcp data");
    socket.destroy();
  });
  await new Promise((resolve) => tcp.listen(0, "127.0.0.1", resolve));
  const port = tcp.address().port;
  const udp = dgram.createSocket("udp4");
  udp.on("message", (message) => heard.push(`udp ${message.length} bytes`));
  await new Promise((resolve) => udp.bind(port, "127.0.0.1", resolve));
  return { port, heard, close: () => { tcp.closeAllConnections(); tcp.close(); udp.close(); } };
}

// The test's own main: argv after the script are the app's origin, "guard" or "control", and the cases as JSON.
fs.writeFileSync(path.join(tmpDir, "main.js"), `
const { app, BrowserWindow, shell } = require("electron");
const path = require("node:path");
const { guardFrames } = require("./frame-guard.js");
app.commandLine.appendSwitch("host-resolver-rules", ${JSON.stringify(`MAP ${TURN_NAME} 127.0.0.1`)});
const [appOrigin, how, casesJson] = process.argv.slice(-3);
const cases = JSON.parse(casesJson);
app.setPath("userData", path.join(${JSON.stringify(tmpDir)}, "user-data-" + how));
const opened = [];
shell.openExternal = async (url) => { opened.push(url); };
const isAppOrigin = (url) => { try { return new URL(url).origin === appOrigin; } catch { return false; } };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Each case closes its window before the next opens; the app quits only when the cases are done.
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  const results = {};
  for (const { name, port } of cases) {
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
    const windows = [];
    const navigated = [];
    win.webContents.on("did-frame-navigate", (_event, url, code, _status, isMainFrame) => { if (!isMainFrame) navigated.push(url + " " + code); });
    win.webContents.setWindowOpenHandler(({ url }) => { windows.push(url); return { action: "deny" }; });
    if (how === "guard") guardFrames(win.webContents, isAppOrigin);
    // A frame that moves while the page loads can end the load early; the wait below still lets it all happen.
    await win.loadURL(appOrigin + "/parent?case=" + name + "&port=" + port).catch(() => undefined);
    await wait(name.startsWith("rtc") ? 4000 : 1500);
    const frames = [];
    // A frame with sandbox="" runs no script, so only a frame that runs one says what it drew.
    for (const frame of win.webContents.mainFrame.frames) {
      let drew = null;
      try { drew = await frame.executeJavaScript("document.body.lastChild && document.body.lastChild.textContent"); } catch {}
      frames.push({ url: frame.url, drew });
    }
    results[name] = { page: win.webContents.getURL(), frames, navigated, windows };
    win.destroy();
  }
  console.log("RESULT " + JSON.stringify({ results, opened }));
  app.quit();
});
`);

/** One run of every case, with or without the guard: each case's listener's hearing and the window's answers. */
async function run(how) {
  const listeners = {};
  for (const name of [...Object.keys(LEAVES), "loads"]) listeners[name] = await listenerFor();
  const cases = Object.entries(listeners).map(([name, listener]) => ({ name, port: listener.port }));
  try {
    const out = await new Promise((resolve, reject) => {
      const child = spawn(electron, [path.join(tmpDir, "main.js"), appOrigin, how, JSON.stringify(cases)], { stdio: ["ignore", "pipe", "pipe"] });
      let text = "";
      let errors = "";
      child.stdout.on("data", (chunk) => { text += chunk; });
      child.stderr.on("data", (chunk) => { errors += chunk; });
      const limit = setTimeout(() => child.kill("SIGKILL"), 120_000);
      child.on("exit", () => {
        clearTimeout(limit);
        const line = text.split("\n").find((each) => each.startsWith("RESULT "));
        if (!line) return reject(new Error(`${how}: the window gave no result: ${text.trim()} ${errors.trim().slice(-2000)}`));
        resolve(JSON.parse(line.slice("RESULT ".length)));
      });
    });
    // Late packets of a peer connection still count.
    await new Promise((resolve) => setTimeout(resolve, 500));
    return { ...out, heard: Object.fromEntries(Object.entries(listeners).map(([name, listener]) => [name, [...new Set(listener.heard)]])) };
  } finally {
    for (const listener of Object.values(listeners)) listener.close();
  }
}

// What the WebRTC policy doesn't close: a script in a frame that has WebRTC
// can open a TURN connection over TCP to a server it names, by address or by
// a name it has looked up, and send through it what the frame holds. The leftover may hear TCP
// connections and the data a TURN client sends over them: an HTTP request or
// a UDP packet is the leftover grown.
const LEFTOVER = new Set(["rtc-turn-tcp", "rtc-turn-tcp-name"]);
const leftoverHolds = (heard) => heard.every((each) => each === "tcp connection" || each === "tcp data");
let failed = false;
const check = (name, ok, detail) => {
  console.log(`${ok ? "  ok  " : "  FAIL"} ${name}${ok ? "" : `: ${detail}`}`);
  if (!ok) failed = true;
};
const left = [];
try {
  console.log("frame guard smoke");
  const control = await run("control");
  const guarded = await run("guard");
  for (const name of Object.keys(LEAVES)) {
    const kind = name.startsWith("rtc") ? (name.endsWith("udp") ? "udp" : "tcp") : "tcp";
    const controlHeard = control.heard[name].filter((each) => each.startsWith(kind));
    check(`control, ${name}: Electron alone lets the frame reach the listener (why the shell guards it)`, controlHeard.length > 0, `the listener heard ${JSON.stringify(control.heard[name])}`);
    const result = guarded.results[name];
    if (LEFTOVER.has(name)) {
      const heard = guarded.heard[name];
      check(`guarded, ${name}: the accepted leftover reaches the listener over TCP, connections and a TURN client's data, never an HTTP request or UDP`, leftoverHolds(heard), `the leftover grew: the listener heard ${JSON.stringify(heard)}`);
      left.push(`${name}: ${heard.includes("tcp data") ? "reaches the listener over TCP and sends it data" : heard.length > 0 ? "reaches the listener over TCP" : "reached nothing this run"}`);
    } else {
      check(`guarded, ${name}: nothing reaches the listener, TCP or UDP`, guarded.heard[name].length === 0, `the listener heard ${JSON.stringify(guarded.heard[name])}`);
    }
    check(`guarded, ${name}: the page stays, the frame stays the app's, and no window opens`, result.page.startsWith(`${appOrigin}/parent`) && result.frames.every((frame) => frame.url.startsWith(appOrigin)) && result.windows.length === 0, JSON.stringify(result));
  }
  check("guarded: nothing was handed to the system to open", guarded.opened.length === 0, JSON.stringify(guarded.opened));
  const loads = guarded.results.loads;
  const expected = [`${appOrigin}/text`, "about:srcdoc", `${appOrigin}/locked?case=sealed`];
  check("guarded: the frames the viewer draws load: a file route in sandbox=\"\", a srcdoc frame, and a locked frame, whose script runs", JSON.stringify(loads.frames.map((frame) => frame.url)) === JSON.stringify(expected) && expected.every((url) => loads.navigated.includes(`${url} 200`) || (url === "about:srcdoc" && loads.navigated.some((each) => each.startsWith("about:srcdoc ")))) && loads.frames[2]?.drew === "drawn by its script", JSON.stringify(loads));
} catch (error) {
  check("the runs ran", false, error.message);
} finally {
  appServer.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
for (const line of left) console.log(`  LEFT ${line}`);
if (left.some((line) => line.startsWith("rtc-turn-tcp-name: reaches"))) console.log(`  LEFT the frame looks a TURN server's name up: on a person's computer that lookup goes out to their DNS server, and the name itself can carry what the frame holds`);
console.log(`frame guard smoke: ${failed ? "FAIL" : "PASS, with the accepted leftover above"}`);
process.exit(failed ? 1 : 0);
