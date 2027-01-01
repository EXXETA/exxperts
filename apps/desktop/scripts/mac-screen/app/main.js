// Lets macOS ask for the two permissions in a process it counts by itself, waits for the person, then looks who can take a
// picture of the made-up window: that process, and none of the others. The app opens no window of its own.
const { app, systemPreferences, utilityProcess } = require("electron");
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const { folder, node, box, waitMs, osascript, sandbox } = JSON.parse(fs.readFileSync(path.join(__dirname, "where.json"), "utf8"));
const script = (how) => ["-l", "JavaScript", path.join(folder, "see.js"), how, folder];
const mark = (name) => fs.writeFileSync(path.join(folder, name), ""), is = (name) => fs.existsSync(path.join(folder, name));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A fresh one each time: one that heard "no" goes on saying so after the person's yes. */
const helper = (how) => new Promise((resolve) => {
  const child = utilityProcess.fork(path.join(__dirname, "hands.js"), [], { disclaim: true, serviceName: "Exxperts screen test" });
  const done = (got) => { clearTimeout(late); resolve(got); child.kill(); }, late = setTimeout(() => done({ failed: "no answer in 60 s" }), 60_000);
  child.on("message", done);
  child.on("exit", () => done({ failed: "the helper ended" }));
  child.postMessage({ command: osascript, args: script(how) });
});
const started = (command, args) => new Promise((resolve) => execFile(command, args, { encoding: "utf8", timeout: 60_000 }, (error, stdout, stderr) => { try { resolve(JSON.parse(stdout)); } catch { resolve({ failed: String(stderr || error || stdout).trim().slice(0, 400) }); } }));
/** As the app itself, as a command of its server, and as such a command in the rooms' protection. */
const others = async (how) => ({
  app: await started(osascript, script(how)),
  commandOfTheServer: await started(node, ["-e", `require("node:child_process").execFile(${JSON.stringify(osascript)}, ${JSON.stringify(script(how))}, (error, out, err) => process.stdout.write(out || JSON.stringify({ failed: String(err || error).slice(0, 400) })))`]),
  boxedCommand: await started(sandbox, ["-p", box, osascript, ...script(how)]),
});

async function test(found) {
  const allowed = async (which) => {
    found[`ask-${which}`] = await helper(`ask-${which}`);
    let has = found[`ask-${which}`].may?.[which] === true;
    if (!has) mark(`asked-${which}`);
    for (const until = Date.now() + waitMs; !has && !is("stop") && Date.now() < until;) { await sleep(2500); has = (await helper("may")).may?.[which] === true; }
    return has;
  };
  found.before = { helper: await helper("may"), ...await others("may") };
  if (!await allowed("parts") || !await allowed("pictures")) { found.ended = "not allowed, or stopped"; return; }
  found.helper = await helper("look");
  mark("others");
  await sleep(4000);
  // The app's own word for itself, then what each of them really gets.
  found.appSaysOfItself = systemPreferences.getMediaAccessStatus?.("screen");
  Object.assign(found, await others("look"));
  const sees = (who) => ["memory", "program"].filter((way) => found[who][way]?.picture && found[who][way].pink > 0), hasAny = (who) => found[who].may?.parts === true || found[who].may?.pictures === true || sees(who).length > 0;
  const mine = sees("helper");
  found.verdict = {
    helperSees: mine,
    passwordCovered: mine.length > 0 && mine.every((way) => found.helper[way].blue > 0 && found.helper[way].painted?.blue === 0 && found.helper[way].painted.pink > 0),
    helperKnowsTheButton: found.helper.parts?.underThePoint?.[1] === "Post",
    othersWithAnything: ["app", "commandOfTheServer", "boxedCommand"].filter(hasAny),
  };
}

app.dock?.hide();
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  const found = {};
  try { await test(found); } catch (error) { found.failed = String(error?.stack ?? error); }
  fs.writeFileSync(path.join(folder, "found.json"), `${JSON.stringify(found, null, 1)}\n`);
  app.exit(0);
});
