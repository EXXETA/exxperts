// The process that macOS counts by itself: starts the one script it is told and hands back what that said.
const { execFile } = require("node:child_process");
process.parentPort.once("message", ({ data }) => {
  execFile(data.command, data.args, { encoding: "utf8", timeout: 60_000 }, (error, stdout, stderr) => {
    let got;
    try { got = JSON.parse(stdout); } catch { got = { failed: String(stderr || error || stdout).trim().slice(0, 400) }; }
    process.parentPort.postMessage(got);
  });
});
