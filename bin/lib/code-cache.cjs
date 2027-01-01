// Loaded before the bundled server (server-entry.cjs). Node compiles the
// server's 20 MB file anew on every start; with this it keeps the compiled
// code in the data folder, and the next start reads it from there, which is
// about a third of the start on any computer and a second or more on a slow
// one. Only a time saver: where it can't be kept, the server starts as before.
//
// The compiled code runs as the server does, so it is kept where the app's own
// sign-in is, closed to other accounts and to what rooms run, and never in the
// computer's shared temporary folder, Node's own choice. Node takes it only for
// exactly the same file, Node version and processor.
//
// Switched on by a call and not by NODE_COMPILE_CACHE: the programs a room
// starts would inherit that and write here too.
const fs = require("node:fs");
const nodeModule = require("node:module");
const path = require("node:path");
const { productAppStatePath } = require("./product-state-paths.cjs");

const SERVER = path.join(__dirname, "..", "..", "apps", "web-server", "dist", "server.mjs");
// Late enough that the start itself is over, and early enough to come before most stops: Windows ends the server without
// letting it write anything.
const KEEP_AFTER_MS = 20_000;

function start() {
  if (typeof nodeModule.enableCompileCache !== "function") return;
  const { size, mtimeMs } = fs.statSync(SERVER);
  const all = productAppStatePath("server-code");
  const own = `${size}-${Math.round(mtimeMs)}`;
  fs.mkdirSync(path.join(all, own), { recursive: true, mode: 0o700 });
  nodeModule.enableCompileCache(path.join(all, own));
  setTimeout(() => {
    try { nodeModule.flushCompileCache?.(); } catch {}
    // An update brings a new file, and what was kept for the one before is never read again.
    fs.readdir(all, (_error, names = []) => {
      for (const name of names) if (name !== own && /^\d+-\d+$/.test(name)) fs.rm(path.join(all, name), { recursive: true, force: true }, () => {});
    });
  }, KEEP_AFTER_MS).unref();
}

try { start(); } catch {}
