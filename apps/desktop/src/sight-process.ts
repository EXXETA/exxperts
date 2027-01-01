// The one process that may read what stands on a Mac's screen. macOS gives such a permission to an app and to all that the app
// starts, a room's commands too, unless a process is started to be counted by itself (sight.ts does). So this one starts
// nothing but the system's script host with our own script, and hands lines through. It ends with the app, or minutes after
// the last question.
import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { MAC_SIGHT } from "./sight-mac";

const child = spawn("/usr/bin/osascript", ["-l", "JavaScript", "-e", MAC_SIGHT.replace("__APP__", String(Number(process.argv[2])))], { stdio: ["pipe", "pipe", "ignore"] });
const decoder = new StringDecoder("utf8");
let rest = "";
child.stdout.on("data", (chunk: Buffer) => {
  rest += decoder.write(chunk);
  for (let end = rest.indexOf("\n"); end >= 0; end = rest.indexOf("\n")) {
    process.parentPort.postMessage(rest.slice(0, end));
    rest = rest.slice(end + 1);
  }
});
child.stdin.on("error", () => process.exit(1));
child.on("error", () => process.exit(1));
child.on("exit", () => process.exit(0));
process.parentPort.on("message", ({ data }: { data: unknown }) => { if (typeof data === "string") child.stdin.write(`${data}\n`); });
