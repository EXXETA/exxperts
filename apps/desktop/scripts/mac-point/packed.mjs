// The app as `npm run package` made it, packed once more under a name of its own that the system never met, with a home of its
// own and a scripted AI, so that a person can try it at their Mac beside the installed one (point.mjs).
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { createRequire } from "node:module";
import { desktopRoot, require } from "../packed-tiny.mjs";

const freePort = () => new Promise((resolve) => { const probe = net.createServer().listen(0, "127.0.0.1", () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** What keeps the copy to its folder: its own data, no key in the Keychain, no exxperts:// links, no update. */
export const kept = ({ home, port }, ai) => ({ EXXPERTS_DESKTOP_SCRATCH_HOME: home, EXXPERTS_DATA_DIR: home, EXXPERTS_DESKTOP_PORT: String(port), EXXPERTS_KEY_STORE: "off", EXXPERTS_DESKTOP_UPDATE_FEED: `${ai.address}/feed` });

/** `input`: what its AI takes, "image" too where it sees pictures. */
export function writeHome(home, address, input = ["text"]) {
  const app = path.join(home, ".exxperts", "app"), agent = path.join(home, ".exxperts", "agent");
  for (const folder of [app, agent]) fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
  write(path.join(agent, "models.json"), { providers: { "made-up": { name: "Made up", baseUrl: `${address}/v1`, api: "openai-completions", models: [{ id: "made-up", name: "Made up", input, contextWindow: 128000, maxTokens: 16000 }] } } });
  write(path.join(agent, "auth.json"), { "made-up": { type: "api_key", key: "made-up" } });
  write(path.join(app, "custom-ai-profiles.json"), { version: 1, profiles: [{ id: "custom-made-up", providerId: "made-up", label: "Made up", roomModels: ["made-up"], learnModel: "made-up", reviewMemoryModel: "made-up" }] });
  write(path.join(app, "persistent-agent-ai-profile.json"), { profileId: "custom-made-up" });
}

/** On a Mac only. `makeRooms(ask)` makes the rooms, where `ask(path, method, value)` speaks to the copy's own server. */
export async function pack(folder, { name, id, startAi, makeRooms }) {
  const server = path.join(desktopRoot, "build", "server"), tools = path.join(desktopRoot, "build", "tools");
  for (const needed of [server, tools]) if (!fs.existsSync(needed)) throw new Error(`${needed} isn't there: run npm run package first`);
  if (fs.existsSync(folder)) throw new Error(`${folder} is there already: each try has a new folder`);
  fs.mkdirSync(folder, { recursive: true });
  const settings = require("js-yaml").load(fs.readFileSync(path.join(desktopRoot, "electron-builder.yml"), "utf8"));
  // Nothing on the computer may take this copy for the real app: neither the Accessibility list nor a link.
  delete settings.protocols;
  Object.assign(settings, { appId: `com.exxeta.exxperts.${id}-${Date.now()}`, productName: name, publish: null, electronVersion: require("electron/package.json").version, electronDist: path.join(desktopRoot, "node_modules/electron/dist") });
  settings.directories.output = path.join(folder, "out");
  settings.extraResources = [{ from: server, to: "server" }, { from: tools, to: "tools" }];
  settings.mac.target = "dir";
  const file = path.join(folder, "electron-builder.json"), { NODE_OPTIONS: _none, ...env } = process.env;
  fs.writeFileSync(file, JSON.stringify(settings));
  const packed = spawnSync(process.execPath, [require.resolve("electron-builder/cli.js"), "--mac", "dir", "--config", file, "--projectDir", desktopRoot, "--publish", "never"], { cwd: desktopRoot, env, encoding: "utf8" });
  const app = path.join(folder, "out", "mac-arm64", `${name}.app`), program = path.join(app, "Contents", "MacOS", name), root = path.join(app, "Contents", "Resources", "server", "app");
  if (packed.status !== 0 || !fs.existsSync(program)) throw new Error(`it wasn't packed\n${packed.stdout}${packed.stderr}`);
  execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
  const { getCurrentFuseWire } = createRequire(require.resolve("electron-builder/cli.js"))("@electron/fuses"), wire = await getCurrentFuseWire(program);
  // As Electron numbers them: as Node, NODE_OPTIONS and the inspector shut (48 is "0"), only from its own sealed package (49).
  if (![0, 2, 3].every((at) => wire[at] === 48) || ![4, 5].every((at) => wire[at] === 49)) throw new Error("the ways in for a stranger's script aren't shut in this copy");

  // Its own server makes the rooms, without the app, so that nothing is left to set up while the person waits.
  const made = { folder, app, program, home: path.join(folder, "home"), port: await freePort() }, ai = await startAi(), token = "made-up-for-the-first-start";
  writeHome(made.home, ai.address);
  const { serverLaunchArgs } = require(path.join(root, "bin", "lib", "server-entry.cjs"));
  const child = spawn(path.join(root, "..", "vendor", "node", "bin", "node"), serverLaunchArgs(root), { cwd: root, stdio: ["ignore", "ignore", "pipe"], env: { ...env, ...kept(made, ai), EXXETA_HOME: root, NODE_ENV: "production", PORT: String(made.port), EXXPERTS_STATE_HOME: made.home, EXXPERTS_CODING_AGENT_DIR: path.join(made.home, ".exxperts", "agent"), EXXPERTS_AUTH_TOKEN: token } });
  let said = "";
  child.stderr.on("data", (more) => { said += more; });
  try {
    const at = `http://127.0.0.1:${made.port}`;
    for (const by = Date.now() + 60_000; !(await fetch(`${at}/healthz`).then(({ ok }) => ok, () => false));) { if (Date.now() > by || child.exitCode !== null) throw new Error(`its server didn't start\n${said}`); await wait(200); }
    await makeRooms(async (address, method, value) => { const answer = await fetch(at + address, { method, headers: { "content-type": "application/json", "X-Exxperts-Auth": token }, body: JSON.stringify(value) }); if (!answer.ok) throw new Error(`${method} ${address}: ${answer.status} ${await answer.text()}`); });
  } finally {
    const ended = new Promise((resolve) => child.once("exit", resolve));
    if (child.exitCode === null) { child.kill(); await ended; }
    ai.close();
  }
  fs.writeFileSync(path.join(folder, "packed.json"), JSON.stringify(made));
  return made;
}
