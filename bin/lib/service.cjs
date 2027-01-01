// exxperts as a service on a Linux computer that stays on: a systemd unit of
// the person's own user, so it starts with the computer, comes back after a
// crash and never runs as root. It starts the same launcher as `exxperts`
// does, so it listens where that listens: on this computer only. Phones and
// other computers come in through Phone access (`exxperts pair`), or, to set
// it up, through the person's own SSH connection (`exxperts service link`).
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const stateProfiles = require("./state-profiles.cjs");

const UNIT = "exxperts.service";
const SERVICE_HELP = `Usage: exxperts service <install | status | link | remove>
Keeps exxperts running on a Linux computer that stays on, also when nobody is signed in.

  install [--port <number>]  Start it now, and every time the computer starts.
  status                     Say whether it runs, and where to look when it doesn't.
  link                       How to open it from the computer you sit at, with the sign-in link.
  remove                     Stop it and take it out. Your rooms and files stay.`;
const LINUX_ONLY = "exxperts service works on Linux with systemd. On a Mac or Windows, the desktop app keeps running in the background: see Settings, General.";
const AS_YOURSELF = `Run this as your own user, not as root: a room's commands would run as root too.
If this computer has no other user yet, make one, and install exxperts as that one:
  adduser me
  loginctl enable-linger me
  su - me`;

const unitFolder = (env = process.env) => path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "systemd", "user");
const unitPath = (env = process.env) => path.join(unitFolder(env), UNIT);

// systemd reads % as the start of a specifier everywhere and $ as a variable
// in a command line; quotes and backslashes are its own too.
const quoted = (value) => `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%")}"`;
const word = (value) => quoted(value).replace(/\$/g, "$$$$");

/** What starts it. The installer's own launcher stays right through an update, which moves everything behind it. */
function startWords(root) {
  const launcher = path.join(os.homedir(), ".local", "bin", "exxperts");
  try {
    // Only when it is this install's: a computer can hold a checkout beside an installed copy.
    const target = /exec "([^"]+)\/exxperts"/.exec(fs.readFileSync(launcher, "utf8"));
    if (target && fs.realpathSync(path.join(target[1], "app")) === fs.realpathSync(root)) return [launcher];
  } catch {}
  return [process.execPath, path.join(root, "bin", "exxperts.cjs")];
}

function unitText({ start, port, env = process.env }) {
  const kept = { EXXPERTS_SERVICE: "1", PATH: env.PATH || "/usr/local/bin:/usr/bin:/bin" };
  // Where the person keeps the data, when they say so by variable: without it the service would start empty beside it.
  if (env.EXXPERTS_DATA_DIR) kept.EXXPERTS_DATA_DIR = env.EXXPERTS_DATA_DIR;
  return `# Written by \`exxperts service install\`, which writes it anew each time.
[Unit]
Description=exxperts
Documentation=https://github.com/EXXETA/exxperts/blob/main/docs/your-own-server.md
StartLimitIntervalSec=300
StartLimitBurst=5

[Service]
ExecStart=${[...start, "--no-open", "--port", port].map(word).join(" ")}
${Object.entries(kept).map(([name, value]) => `Environment=${quoted(`${name}=${value}`)}`).join("\n")}
UMask=0077
Restart=on-failure
RestartSec=5
# A room's command that runs out of memory must not take exxperts with it.
OOMPolicy=continue
TimeoutStopSec=20

[Install]
WantedBy=default.target
`;
}

/** The port in the unit that is there, for the commands that talk to it. */
function servicePort(env = process.env) {
  try {
    return /^ExecStart=.*"--port" "(\d+)"/m.exec(fs.readFileSync(unitPath(env), "utf8"))?.[1] ?? null;
  } catch {
    return null;
  }
}

// Over SSH, or after `su`, the variable that leads to the person's own systemd can be missing while the socket is there.
function userEnv() {
  if (process.env.XDG_RUNTIME_DIR) return process.env;
  const folder = `/run/user/${process.getuid()}`;
  return fs.existsSync(folder) ? { ...process.env, XDG_RUNTIME_DIR: folder } : process.env;
}

function run(command, args) {
  const res = spawnSync(command, args, { encoding: "utf8", env: userEnv(), timeout: 60_000 });
  return { ok: !res.error && res.status === 0, missing: res.error?.code === "ENOENT", said: `${res.stdout || ""}${res.stderr || ""}`.trim() };
}
const systemctl = (...args) => run("systemctl", ["--user", ...args]);

/**
 * Whether systemd has started exxperts again by itself after a crash. It counts those starts, and any other start (the
 * computer's, `systemctl restart`) begins the count anew, so a unit an earlier version wrote needs nothing new. No
 * answer counts as yes: a temporary chat deleted wrongly is lost, one kept wrongly goes a day after its last message.
 */
const startedAfterCrash = () => !/^NRestarts=0$/m.test(systemctl("show", UNIT, "--property=NRestarts").said);

const answers = (port) => new Promise((resolve) => {
  const req = http.get(`http://127.0.0.1:${port}/healthz`, (res) => {
    res.resume();
    resolve(res.statusCode === 200);
  });
  req.on("error", () => resolve(false));
  req.setTimeout(1500, () => {
    req.destroy();
    resolve(false);
  });
});

async function answersWithin(port, seconds) {
  for (const until = Date.now() + seconds * 1000; Date.now() < until;) {
    if (await answers(port)) return true;
    // A start that failed for good isn't worth the whole wait.
    if (systemctl("is-failed", UNIT).said === "failed") return false;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

const LOOK_WHY = "  journalctl --user -u exxperts -n 50     what it said, and how to fix it";

class Stop extends Error {}

function checkComputer() {
  if (process.platform !== "linux") throw new Stop(LINUX_ONLY);
  if (process.getuid() === 0) throw new Stop(AS_YOURSELF);
  const asked = systemctl("show-environment");
  if (asked.missing) throw new Stop("This Linux has no systemd, which exxperts service needs. Start `exxperts --no-open` with what your system uses instead.");
  if (!asked.ok) throw new Stop(`Your user's own systemd doesn't answer (${asked.said.split("\n")[0]}).\nRun this, then try again:\n  sudo loginctl enable-linger ${os.userInfo().username}`);
}

async function install(port, root) {
  checkComputer();
  // Stopped first, so that whatever still answers there isn't the service itself.
  if (servicePort()) systemctl("stop", UNIT);
  if (await answers(port)) {
    throw new Stop(`Something already answers on port ${port}, most likely an exxperts you started yourself. Stop it with Ctrl+C and run this again. If it is another program, choose another port: exxperts service install --port ${Number(port) + 1}`);
  }
  fs.mkdirSync(unitFolder(), { recursive: true });
  fs.writeFileSync(unitPath(), unitText({ start: startWords(root), port }), { mode: 0o600 });
  for (const args of [["daemon-reload"], ["enable", UNIT], ["restart", UNIT]]) {
    const done = systemctl(...args);
    if (!done.ok) throw new Stop(`Could not start the service: ${done.said.split("\n")[0]}\n${LOOK_WHY}`);
  }
  console.log("Starting exxperts. The first start can take a minute.");
  if (!(await answersWithin(port, 180))) throw new Stop(`exxperts is installed as a service but doesn't answer yet. To see why:\n${LOOK_WHY}`);
  // Without this, systemd ends a person's services when they sign out, and starts none before they sign in.
  const user = os.userInfo().username;
  const lingers = run("loginctl", ["enable-linger", user]).ok;
  console.log(`\nexxperts runs, and starts again with this computer. Only this computer can reach it (port ${port}).`);
  if (!lingers) console.log(`\nOne step is left, or it stops when you sign out:\n  sudo loginctl enable-linger ${user}`);
  console.log("\nNext:\n  exxperts service link     open it from the computer you sit at, to choose your AI\n  exxperts pair             pair your phone or another computer");
}

async function status() {
  checkComputer();
  const port = servicePort();
  if (!port) throw new Stop("exxperts isn't installed as a service here. To do it: exxperts service install");
  const now = systemctl("is-active", UNIT).said;
  if (await answers(port)) {
    console.log(`exxperts runs on port ${port}, and only this computer can reach it there.`);
    const lingers = run("loginctl", ["show-user", os.userInfo().username, "--property=Linger"]).said;
    if (lingers === "Linger=no") console.log(`It stops when you sign out. To keep it running:\n  sudo loginctl enable-linger ${os.userInfo().username}`);
    return;
  }
  throw new Stop(`exxperts ${now === "active" || now === "activating" ? "is starting, or got stuck" : "doesn't run"}.\n  systemctl --user restart exxperts       starts it again\n${LOOK_WHY}`);
}

async function link() {
  if (process.platform !== "linux") throw new Stop(LINUX_ONLY);
  const port = servicePort();
  if (!port) throw new Stop("exxperts isn't installed as a service here. To do it: exxperts service install");
  if (!(await answers(port))) throw new Stop("exxperts doesn't run right now. See: exxperts service status");
  const token = activeToken();
  if (!token) throw new Stop("The sign-in link isn't there yet. Try again in a moment.");
  console.log(`1. On the computer you sit at, open a terminal and leave this running:

  ssh -L ${port}:localhost:${port} ${os.userInfo().username}@${addressFromThere()}

2. There, open this link once. It signs that browser in, so show it to nobody:

  http://localhost:${port}/auth/session?token=${encodeURIComponent(token)}

It works while the first line runs. For every day, pair instead: exxperts pair`);
}

/** The address this SSH connection came in on works from there, unless a hosting network put another one in front of it. */
function addressFromThere(env = process.env) {
  const [from, , to] = (env.SSH_CONNECTION || "").split(" ");
  const inside = (address) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|f[cd]|fe80:|::1$)/i.test(address);
  return to && (!inside(to) || inside(from)) ? to : "<this computer's address>";
}

function activeToken() {
  try {
    return fs.readFileSync(stateProfiles.activeTokenPath(stateProfiles.adoptStateHome(os.homedir()).home), "utf8").trim() || null;
  } catch {
    return null;
  }
}

function remove() {
  checkComputer();
  if (!fs.existsSync(unitPath())) throw new Stop("exxperts isn't installed as a service here.");
  const stopped = systemctl("disable", "--now", UNIT);
  if (!stopped.ok) throw new Stop(`Could not stop the service: ${stopped.said.split("\n")[0]}`);
  fs.rmSync(unitPath());
  systemctl("daemon-reload");
  console.log("exxperts no longer runs as a service. Your rooms and files are where they were; `exxperts` starts it by hand.");
}

async function main(argv, root = path.resolve(__dirname, "..", "..")) {
  const [verb, ...rest] = argv;
  if (!verb || verb === "--help" || verb === "-h" || verb === "help" || rest.includes("--help") || rest.includes("-h")) {
    console.log(SERVICE_HELP);
    return;
  }
  try {
    if (verb === "install") {
      let port = servicePort() ?? "8787";
      if (rest.length) {
        if (rest[0] !== "--port" || rest.length !== 2 || !/^\d+$/.test(rest[1]) || Number(rest[1]) < 1024 || Number(rest[1]) > 65535) throw new Stop("Use: exxperts service install --port <a number from 1024 to 65535>");
        port = String(Number(rest[1]));
      }
      await install(port, root);
    } else if (rest.length || !["status", "link", "remove"].includes(verb)) {
      throw new Stop(SERVICE_HELP);
    } else await { status, link, remove }[verb]();
  } catch (err) {
    console.error(err instanceof Stop ? err.message : `exxperts service: ${String(err.message).split("\n")[0]}`);
    process.exitCode = 1;
  }
}

module.exports = { answers, main, servicePort, startedAfterCrash, activeToken, addressFromThere, unitText };
