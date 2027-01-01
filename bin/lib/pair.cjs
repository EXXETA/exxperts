// `exxperts pair`: Phone access from a terminal, for a computer without a
// screen of its own. It presses the same buttons as Settings, Phone access,
// through the same routes, which only this computer's own connection reaches:
// switch it on after a yes, show the code, and ask about the device that
// scanned it. Nothing here pairs a device without the person's answer.
const http = require("node:http");
const os = require("node:os");
const readline = require("node:readline/promises");
const { activeToken, answers, servicePort } = require("./service.cjs");
const { provesItself } = require("./sign-in-link.cjs");

const PAIR_HELP = `Usage: exxperts pair [--port <number>]
Pairs your phone, or a browser on another computer of yours, with the exxperts that runs here.
Both need Tailscale, signed in to the same account.`;

class Stop extends Error {}

const nobody = (port) => `No exxperts answers on port ${port}. Start it first: exxperts service install, or exxperts`;

function ask(port, token, method, route, body) {
  return new Promise((resolve, reject) => {
    const text = body === undefined ? null : JSON.stringify(body);
    const req = http.request({ host: "127.0.0.1", port, path: route, method, headers: { "x-exxperts-auth": token, ...(text ? { "content-type": "application/json", "content-length": Buffer.byteLength(text) } : {}) } }, (res) => {
      let said = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { said += chunk; });
      res.on("end", () => {
        let answer = {};
        try { answer = JSON.parse(said); } catch {}
        if (res.statusCode === 200) resolve(answer);
        else if (res.statusCode === 401) reject(new Stop("The exxperts that answers here belongs to another user or another data folder."));
        else reject(new Stop(answer.error || `exxperts answered with an error (${res.statusCode}).`));
      });
    });
    req.on("error", () => reject(new Stop(nobody(port))));
    req.setTimeout(20_000, () => req.destroy());
    req.end(text ?? undefined);
  });
}

/** The name comes from the device, so nothing in it may move the cursor or colour the terminal. */
const plain = (name) => String(name).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "").slice(0, 60);

/** Addresses like Tailscale's are also used inside some hosting networks. On Linux, Tailscale's own network has its name. */
function otherNetwork(address) {
  if (process.platform !== "linux" || process.env.EXXPERTS_REMOTE_TEST_ADDRESS) return null;
  const found = Object.entries(os.networkInterfaces()).find(([, list]) => list.some((one) => one.address === address));
  return found && !/^tailscale/.test(found[0]) ? found[0] : null;
}

async function pair(port) {
  const token = String(process.env.EXXPERTS_AUTH_TOKEN || "").trim() || activeToken();
  if (!token) throw new Stop("No exxperts has run here yet. Start it first: exxperts service install, or exxperts");
  // The token goes only to the server that knows it already, not to whatever took the port.
  if (!(await provesItself(port, token))) {
    throw new Stop((await answers(port))
      ? "What answers here isn't your exxperts, or it has been running since before an update. Close it, start exxperts again, and then this."
      : nobody(port));
  }
  const call = (method, route, body) => ask(port, token, method, route, body);
  const lines = readline.createInterface({ input: process.stdin, output: process.stdout });
  lines.on("SIGINT", () => {
    console.log("\nStopped. Nothing was paired.");
    process.exit(130);
  });
  try {
    const now = await call("GET", "/api/remote/status");
    const address = now.address ?? now.tunnelAddress;
    if (!address) throw new Stop("This computer isn't on Tailscale yet. Install it from https://tailscale.com/download, run `sudo tailscale up`, and then this again.");
    const other = otherNetwork(address);
    if (other) {
      console.log(`${address} looks like a Tailscale address, but it belongs to the network "${other}". Others on that network could reach the pairing page.`);
      if (!/^y(es)?$/i.test((await lines.question("Go on all the same? [y/N] ")).trim())) throw new Stop("Nothing was changed.");
    }
    if (!now.enabled) {
      console.log(`Phone access is off. Switched on, exxperts also answers at ${address}, which only devices in your own Tailscale network reach, and only paired ones get in.`);
      if (!/^y(es)?$/i.test((await lines.question("Switch it on? [y/N] ")).trim())) throw new Stop("It stays off.");
      await call("POST", "/api/remote/enable", {});
    }
    // Only the device this code brings is asked about here: one that waited before is left to Settings.
    const before = new Set((await call("GET", "/api/remote/enroll-pending")).pending.map((one) => one.requestId));
    const code = await call("POST", "/api/remote/enroll-code", {});
    console.log("\nScan this with your phone, or open the address in the other computer's browser. It works once, for ten minutes.\n");
    require("qrcode-terminal").generate(code.url, { small: true }, (drawn) => console.log(drawn));
    console.log(`${code.url}\n\nWaiting for the device. Ctrl+C stops.`);
    const until = code.expiresAt ? new Date(code.expiresAt).getTime() : Date.now() + 600_000;
    let waiting = [];
    while (!waiting.length) {
      if (Date.now() > until) throw new Stop("The code ran out. Run `exxperts pair` again for a new one.");
      await new Promise((r) => setTimeout(r, 1000));
      waiting = (await call("GET", "/api/remote/enroll-pending")).pending.filter((one) => !before.has(one.requestId));
    }
    const device = waiting[0];
    const name = plain(device.deviceName) || "A device";
    console.log(`\n${name} wants to pair. Is it yours, and in your hand?\n  1  Yes, with full access\n  2  Yes, for viewing only\n  3  No`);
    let answer = "";
    while (!/^[123]$/.test(answer)) answer = (await lines.question("1, 2 or 3: ")).trim();
    if (answer === "3") {
      await call("POST", "/api/remote/enroll-deny", { requestId: device.requestId });
      throw new Stop(`${name} was turned away.`);
    }
    await call("POST", "/api/remote/enroll-approve", { requestId: device.requestId, capability: answer === "2" ? "read-only" : "full" });
    console.log(`${name} is paired${answer === "2" ? " for viewing only" : ""}. It opens exxperts by itself.`);
  } finally {
    lines.close();
  }
}

async function main(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(PAIR_HELP);
    return;
  }
  try {
    let port = servicePort() ?? process.env.PORT ?? "8787";
    if (argv.length) {
      if (argv[0] !== "--port" || argv.length !== 2 || !/^\d+$/.test(argv[1])) throw new Stop(PAIR_HELP);
      port = argv[1];
    }
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Stop("exxperts pair asks you things, so run it in a terminal yourself.");
    await pair(Number(port));
  } catch (err) {
    console.error(err instanceof Stop ? err.message : `exxperts pair: ${String(err.message).split("\n")[0]}`);
    process.exitCode = 1;
  }
}

module.exports = { main };
