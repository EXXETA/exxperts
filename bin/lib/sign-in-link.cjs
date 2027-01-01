// Sign-in links a program opens, and the proof that it opens them at the
// right place. The launcher, the desktop app and the server share it.
//
// Every account of a computer can read the words a program is started with,
// so a link handed to the browser carries a code that works once and for a
// few minutes, never the token itself. And another program may hold the port
// first: before a link goes anywhere, what answers there has to show that it
// knows the token, without being told it.
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");

const CODE_LIVES_MS = 10 * 60_000;

const sign = (token, words) => crypto.createHmac("sha256", token).update(words).digest("hex");

function same(one, other) {
  const a = Buffer.from(String(one));
  const b = Buffer.from(String(other));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** `kind` keeps codes apart: one made for a link is good for nothing else. */
function mintCode(token, kind, now = Date.now()) {
  const words = `${(now + CODE_LIVES_MS).toString(36)}.${crypto.randomBytes(16).toString("hex")}`;
  return `${words}.${sign(token, `code:${kind}:${words}`)}`;
}

/** When the code ends, or null for one that isn't ours or is too old. That it goes only once is the server's to remember. */
function codeEnds(token, kind, code, now = Date.now()) {
  const [until, nonce, signed, more] = String(code).split(".");
  if (!until || !nonce || !signed || more !== undefined) return null;
  if (!same(signed, sign(token, `code:${kind}:${until}.${nonce}`))) return null;
  const ends = parseInt(until, 36);
  return ends > now ? ends : null;
}

/** What only a server with this token, on this port, can answer to `asked`; null for a question that isn't one of ours. */
function proof(token, port, asked) {
  return /^[0-9a-f]{32}$/.test(asked) ? sign(token, `running:${Number(port)}:${asked}`) : null;
}

/** Whether the server that answers on this port knows the token. */
function provesItself(port, token, timeoutMs = 1500) {
  const asked = crypto.randomBytes(16).toString("hex");
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: `/healthz?prove=${asked}`, agent: false }, (res) => {
      let said = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        said += chunk;
        if (said.length > 4096) req.destroy();
      });
      res.on("error", () => resolve(false));
      res.on("end", () => {
        try {
          resolve(same(JSON.parse(said).proof, proof(token, port, asked)));
        } catch {
          resolve(false);
        }
      });
    });
    req.on("error", () => resolve(false));
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      resolve(false);
    });
  });
}

/**
 * The exxperts that runs on this data folder now, its port and its process, or null. Two of them would write over each
 * other's notes and tasks. The server's note (running-here.ts) only says where to ask: after a crash nobody proves itself
 * there, and a copy of the folder lies at another place, so neither ever keeps one from starting.
 */
async function runningOn(folder, token) {
  try {
    const { port, pid, folder: noted } = JSON.parse(fs.readFileSync(path.join(folder, "running.json"), "utf8"));
    if (!token || noted !== fs.realpathSync.native(folder) || !(await provesItself(port, token))) return null;
    return { port, pid: Number.isInteger(pid) && pid > 1 ? pid : null };
  } catch {
    return null;
  }
}

/**
 * Whether a program listens on the port at [::1]. The server never does, and a
 * browser may try that address first for "localhost".
 */
function heldOnIpv6(port, timeoutMs = 500) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "::1", port });
    const end = (held) => {
      socket.destroy();
      resolve(held);
    };
    socket.on("connect", () => end(true));
    socket.on("error", () => end(false));
    socket.setTimeout(timeoutMs, () => end(false));
  });
}

/** The app's address for a browser: "localhost", unless that name would lead to another program. */
async function pageAddress(port, held = heldOnIpv6) {
  return `http://${(await held(port)) ? "127.0.0.1" : "localhost"}:${port}`;
}

/** The path that signs a browser in, once. */
const signInPath = (token) => `/auth/session?open=${mintCode(token, "open")}`;

module.exports = { codeEnds, heldOnIpv6, mintCode, pageAddress, proof, provesItself, runningOn, signInPath };
